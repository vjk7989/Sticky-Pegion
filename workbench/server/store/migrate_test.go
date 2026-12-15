package store

import (
	"context"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fsOf(files map[string]string) fstest.MapFS {
	m := fstest.MapFS{}
	for k, v := range files {
		m[k] = &fstest.MapFile{Data: []byte(v)}
	}
	return m
}

func versions(t *testing.T, s *Store) []int64 {
	t.Helper()
	rows, err := s.db.Query(`SELECT version FROM wb_schema_migrations ORDER BY version`)
	require.NoError(t, err)
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var v int64
		require.NoError(t, rows.Scan(&v))
		out = append(out, v)
	}
	return out
}

func TestNewRejectsNonPostgres(t *testing.T) {
	_, err := New(nil, "mysql")
	require.Error(t, err)
	_, err = New(nil, "postgres")
	require.NoError(t, err)
}

func TestMigrateOrderedAndIdempotent(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	fsys := fsOf(map[string]string{
		"000002_b.up.sql":   `INSERT INTO t (n) VALUES (2)`,
		"000001_a.up.sql":   `CREATE TABLE t (id SERIAL PRIMARY KEY, n INT)`,
		"000010_c.up.sql":   `INSERT INTO t (n) VALUES (10)`,
		"README.md":         "ignored",
		"000003_x.down.sql": `DROP TABLE t`,
	})
	require.NoError(t, migrate(ctx, db, fsys))
	require.NoError(t, migrate(ctx, db, fsys))

	s := &Store{db: db}
	assert.Equal(t, []int64{1, 2, 10}, versions(t, s))
	rows, err := db.Query(`SELECT n FROM t ORDER BY id`)
	require.NoError(t, err)
	defer rows.Close()
	var ns []int
	for rows.Next() {
		var n int
		require.NoError(t, rows.Scan(&n))
		ns = append(ns, n)
	}
	assert.Equal(t, []int{2, 10}, ns)
}

func TestMigrateFailureRollsBack(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_ok.up.sql":    `CREATE TABLE good (id INT)`,
		"000002_bad.up.sql":   `CREATE TABLE half (id INT); SELECT * FROM does_not_exist;`,
		"000003_after.up.sql": `CREATE TABLE after (id INT)`,
	})
	err := migrate(context.Background(), db, fsys)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000002_bad.up.sql")

	s := &Store{db: db}
	assert.Equal(t, []int64{1}, versions(t, s))
	var n int
	require.NoError(t, db.QueryRow(`SELECT count(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('half','after')`).Scan(&n))
	assert.Zero(t, n)
}

func TestMigrateEmpty(t *testing.T) {
	db := newTestDB(t)
	require.NoError(t, migrate(context.Background(), db, fsOf(nil)))
}

func TestMigrateEmbedded(t *testing.T) {
	db := newTestDB(t)
	require.NoError(t, (&Store{db: db}).Migrate(context.Background()))
}

func TestMigrateConcurrent(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE t (id INT)`,
		"000002_b.up.sql": `INSERT INTO t VALUES (1)`,
	})
	var wg sync.WaitGroup
	errs := make([]error, 4)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = migrate(context.Background(), db, fsys)
		}()
	}
	wg.Wait()
	for _, e := range errs {
		require.NoError(t, e)
	}
	var n int
	require.NoError(t, db.QueryRow(`SELECT count(*) FROM t`).Scan(&n))
	assert.Equal(t, 1, n)
	assert.Equal(t, []int64{1, 2}, versions(t, &Store{db: db}))
}
