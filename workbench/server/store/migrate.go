package store

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

//go:embed migrations
var migrationFiles embed.FS

// migrationLockKey is the advisory lock key serializing migration runners.
const migrationLockKey = 7406021001

type migration struct {
	version int64
	name    string
	file    string
}

var (
	versionRe   = regexp.MustCompile(`^[0-9]+$`)
	dollarRe    = regexp.MustCompile(`(?s)\$\$.*?\$\$`)
	commentRe   = regexp.MustCompile(`--[^\n]*`)
	txControlRe = regexp.MustCompile(`(?im)(^|;)[ \t]*(BEGIN|START[ \t]+TRANSACTION|COMMIT|END|ROLLBACK)[ \t]*(;|$)`)
)

// hasTxControl reports top-level transaction control statements, ignoring
// $$-quoted bodies and -- comments.
func hasTxControl(sql string) bool {
	sql = dollarRe.ReplaceAllString(sql, "")
	sql = commentRe.ReplaceAllString(sql, "")
	return txControlRe.MatchString(sql)
}

func loadMigrations(fsys fs.FS) ([]migration, error) {
	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		return nil, err
	}
	var out []migration
	for _, e := range entries {
		fn := e.Name()
		if e.IsDir() || !strings.HasSuffix(fn, ".up.sql") {
			continue
		}
		base := strings.TrimSuffix(fn, ".up.sql")
		num, name, ok := strings.Cut(base, "_")
		if !ok {
			return nil, fmt.Errorf("migration %s: name must be NNNNNN_name.up.sql", fn)
		}
		if !versionRe.MatchString(num) {
			return nil, fmt.Errorf("migration %s: bad version %q", fn, num)
		}
		v, err := strconv.ParseInt(num, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("migration %s: bad version: %w", fn, err)
		}
		for _, o := range out {
			if o.version == v {
				return nil, fmt.Errorf("migrations %s and %s: duplicate version %d", o.file, fn, v)
			}
		}
		body, err := fs.ReadFile(fsys, fn)
		if err != nil {
			return nil, err
		}
		if hasTxControl(string(body)) {
			return nil, fmt.Errorf("migration %s: must not contain BEGIN/COMMIT/ROLLBACK (each file runs in its own transaction)", fn)
		}
		out = append(out, migration{version: v, name: name, file: fn})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].version < out[j].version })
	return out, nil
}

// Migrate applies all pending embedded migrations in version order.
func (s *Store) Migrate(ctx context.Context) error {
	sub, err := fs.Sub(migrationFiles, "migrations")
	if err != nil {
		return err
	}
	return migrate(ctx, s.db, sub)
}

func migrate(ctx context.Context, db *sql.DB, fsys fs.FS) error {
	migs, err := loadMigrations(fsys)
	if err != nil {
		return err
	}
	for _, m := range migs {
		if err := applyOne(ctx, db, fsys, m); err != nil {
			return fmt.Errorf("migration %s: %w", m.file, err)
		}
	}
	return nil
}

func applyOne(ctx context.Context, db *sql.DB, fsys fs.FS, m migration) (err error) {
	body, err := fs.ReadFile(fsys, m.file)
	if err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = tx.Rollback()
		}
	}()
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1)`, migrationLockKey); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS wb_schema_migrations (
		version BIGINT PRIMARY KEY, name TEXT, applied_at BIGINT)`); err != nil {
		return err
	}
	var applied bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM wb_schema_migrations WHERE version = $1)`, m.version).Scan(&applied); err != nil {
		return err
	}
	if applied {
		return tx.Commit()
	}
	if _, err = tx.ExecContext(ctx, string(body)); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_schema_migrations (version, name, applied_at) VALUES ($1, $2, (extract(epoch from now()) * 1000)::bigint)`, m.version, m.name); err != nil {
		return err
	}
	return tx.Commit()
}
