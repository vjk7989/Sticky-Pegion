package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// edgeVersions returns recorded versions in ascending order.
func edgeVersions(t *testing.T, db *sql.DB) []int64 {
	t.Helper()
	return versions(t, &Store{db: db})
}

// edgeTableExists reports whether a table exists in the test schema.
func edgeTableExists(t *testing.T, db *sql.DB, name string) bool {
	t.Helper()
	var ok bool
	require.NoError(t, db.QueryRow(`SELECT EXISTS (SELECT 1 FROM information_schema.tables
		WHERE table_schema = current_schema() AND table_name = $1)`, name).Scan(&ok))
	return ok
}

func edgeInts(t *testing.T, db *sql.DB, q string) []int64 {
	t.Helper()
	rows, err := db.Query(q)
	require.NoError(t, err)
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var n int64
		require.NoError(t, rows.Scan(&n))
		out = append(out, n)
	}
	require.NoError(t, rows.Err())
	return out
}

// --- store.New ---

func TestEdgeNewRejectsDriverVariants(t *testing.T) {
	for _, d := range []string{"", "mysql", "Postgres", "POSTGRES", "pgx", "postgres ", "sqlite3"} {
		s, err := New(nil, d)
		require.Error(t, err, "driver %q", d)
		assert.Nil(t, s)
		assert.Contains(t, err.Error(), "postgres")
	}
	s, err := New(nil, "postgres")
	require.NoError(t, err)
	require.NotNil(t, s)
}

// --- ordering ---

// Numeric, not lexical: lexically "000002" < "000009" < "1_" < "10_", which
// would run the INSERTs before the CREATE TABLE.
func TestEdgeOrderNumericAcrossWidths(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"1_create.up.sql":  `CREATE TABLE ord (id SERIAL PRIMARY KEY, n BIGINT)`,
		"000002_b.up.sql":  `INSERT INTO ord (n) VALUES (2)`,
		"000009_c.up.sql":  `INSERT INTO ord (n) VALUES (9)`,
		"10_d.up.sql":      `INSERT INTO ord (n) VALUES (10)`,
		"0000100_e.up.sql": `INSERT INTO ord (n) VALUES (100)`,
	})
	require.NoError(t, migrate(context.Background(), db, fsys))
	assert.Equal(t, []int64{1, 2, 9, 10, 100}, edgeVersions(t, db))
	assert.Equal(t, []int64{2, 9, 10, 100}, edgeInts(t, db, `SELECT n FROM ord ORDER BY id`))
}

func TestEdgeLoadMigrationsOrderAndFields(t *testing.T) {
	migs, err := loadMigrations(fsOf(map[string]string{
		"10_ten.up.sql":     "",
		"000002_two.up.sql": "",
		"1_one_more.up.sql": "",
	}))
	require.NoError(t, err)
	require.Len(t, migs, 3)
	assert.Equal(t, migration{version: 1, name: "one_more", file: "1_one_more.up.sql"}, migs[0])
	assert.Equal(t, int64(2), migs[1].version)
	assert.Equal(t, int64(10), migs[2].version)
}

// --- duplicate versions ---

// Two files with the same version are rejected at load time, naming both.
func TestEdgeDuplicateVersionRejected(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000003_a.up.sql": `CREATE TABLE dup_a (id INT)`,
		"000003_b.up.sql": `CREATE TABLE dup_b (id INT)`,
	})
	_, err := loadMigrations(fsys)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000003_a.up.sql")
	assert.Contains(t, err.Error(), "000003_b.up.sql")

	require.Error(t, migrate(context.Background(), db, fsys))
	assert.False(t, edgeTableExists(t, db, "wb_schema_migrations"))
	assert.False(t, edgeTableExists(t, db, "dup_a"))
}

// Same numeric version written with different widths also collides.
func TestEdgeDuplicateVersionDifferentWidths(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE w_a (id INT)`,
		"1_b.up.sql":      `CREATE TABLE w_b (id INT)`,
	})
	err := migrate(context.Background(), db, fsys)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000001_a.up.sql")
	assert.Contains(t, err.Error(), "1_b.up.sql")
	assert.False(t, edgeTableExists(t, db, "w_a"))
	assert.False(t, edgeTableExists(t, db, "w_b"))
}

// --- file name filtering ---

func TestEdgeNonMatchingNames(t *testing.T) {
	cases := []struct {
		file    string
		wantErr string // empty: ignored
	}{
		{"abc.up.sql", "name must be NNNNNN_name.up.sql"},
		{"000004.up.sql", "name must be NNNNNN_name.up.sql"},
		{"abc_def.up.sql", "bad version"},
		{"_x.up.sql", "bad version"},
		{"9223372036854775808_big.up.sql", "bad version"}, // int64 max + 1
		{"000005_x.UP.SQL", ""},                           // case-sensitive suffix: ignored
		{"000006_x.up.sql.bak", ""},
		{"000007_x.sql", ""},
		{"000008_x.down.sql", ""},
		{"notes.txt", ""},
	}
	for _, c := range cases {
		t.Run(c.file, func(t *testing.T) {
			migs, err := loadMigrations(fsOf(map[string]string{c.file: "SELECT 1"}))
			if c.wantErr == "" {
				require.NoError(t, err)
				assert.Empty(t, migs)
				return
			}
			require.Error(t, err)
			assert.Contains(t, err.Error(), c.file)
			assert.Contains(t, err.Error(), c.wantErr)
		})
	}
}

// A bad name aborts the whole run before anything is applied.
func TestEdgeBadNameAbortsBeforeApplying(t *testing.T) {
	db := newTestDB(t)
	err := migrate(context.Background(), db, fsOf(map[string]string{
		"000001_ok.up.sql": `CREATE TABLE ok_tbl (id INT)`,
		"000004.up.sql":    `SELECT 1`,
	}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000004.up.sql")
	assert.False(t, edgeTableExists(t, db, "ok_tbl"))
	assert.False(t, edgeTableExists(t, db, "wb_schema_migrations"))
}

// Signed versions are rejected: the version part is digits only.
func TestEdgeSignedVersionsRejected(t *testing.T) {
	for _, fn := range []string{"-1_neg.up.sql", "+5_plus.up.sql"} {
		_, err := loadMigrations(fsOf(map[string]string{fn: ""}))
		require.Error(t, err, fn)
		assert.Contains(t, err.Error(), "bad version", fn)
	}
}

// Subdirectories are skipped, even if named like a migration.
func TestEdgeDirectoryIgnored(t *testing.T) {
	fsys := fsOf(map[string]string{"000001_dir.up.sql/inner.sql": "SELECT 1"})
	migs, err := loadMigrations(fsys)
	require.NoError(t, err)
	assert.Empty(t, migs)
}

// --- int64 max ---

func TestEdgeInt64MaxVersion(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_a.up.sql":              `CREATE TABLE big (id INT)`,
		"9223372036854775807_z.up.sql": `INSERT INTO big VALUES (1)`,
	})
	require.NoError(t, migrate(context.Background(), db, fsys))
	require.NoError(t, migrate(context.Background(), db, fsys))
	assert.Equal(t, []int64{1, 9223372036854775807}, edgeVersions(t, db))
	assert.Equal(t, []int64{1}, edgeInts(t, db, `SELECT count(*) FROM big`))
}

// --- recorded state ---

// No checksum: once recorded, an edited file is never re-run and no error is
// reported.
func TestEdgeChangedFileAfterApplyIsIgnored(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE chg (id INT)`,
	})))
	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE chg_v2 (id INT)`,
	})))
	assert.True(t, edgeTableExists(t, db, "chg"))
	assert.False(t, edgeTableExists(t, db, "chg_v2"))
	// Even renaming the file (same version) is a silent no-op.
	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000001_renamed.up.sql": `SELECT * FROM does_not_exist`,
	})))
	var name string
	require.NoError(t, db.QueryRow(`SELECT name FROM wb_schema_migrations WHERE version = 1`).Scan(&name))
	assert.Equal(t, "a", name)
}

func TestEdgeTableExistsButEmpty(t *testing.T) {
	db := newTestDB(t)
	_, err := db.Exec(`CREATE TABLE wb_schema_migrations (version BIGINT PRIMARY KEY, name TEXT, applied_at BIGINT)`)
	require.NoError(t, err)
	require.NoError(t, migrate(context.Background(), db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE e1 (id INT)`,
		"000002_b.up.sql": `CREATE TABLE e2 (id INT)`,
	})))
	assert.Equal(t, []int64{1, 2}, edgeVersions(t, db))
	assert.True(t, edgeTableExists(t, db, "e1"))
	assert.True(t, edgeTableExists(t, db, "e2"))
}

// Out-of-order: a later version is recorded and an earlier file is new. The
// runner checks each version individually, so the earlier one IS applied.
func TestEdgeOutOfOrderEarlierFileApplied(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000005_late.up.sql": `CREATE TABLE late (id INT)`,
	})))
	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000003_early.up.sql": `CREATE TABLE early (id INT)`,
		"000005_late.up.sql":  `CREATE TABLE late (id INT)`,
	})))
	assert.Equal(t, []int64{3, 5}, edgeVersions(t, db))
	assert.True(t, edgeTableExists(t, db, "early"))
}

func TestEdgeAppliedAtIsEpochMillis(t *testing.T) {
	db := newTestDB(t)
	before := time.Now().Add(-time.Minute).UnixMilli()
	require.NoError(t, migrate(context.Background(), db, fsOf(map[string]string{
		"000001_a.up.sql": `SELECT 1`,
	})))
	after := time.Now().Add(time.Minute).UnixMilli()
	var at int64
	var name string
	require.NoError(t, db.QueryRow(`SELECT applied_at, name FROM wb_schema_migrations WHERE version = 1`).Scan(&at, &name))
	assert.Equal(t, "a", name)
	assert.GreaterOrEqual(t, at, before)
	assert.LessOrEqual(t, at, after)
}

// --- file bodies ---

func TestEdgeMultiStatementWithDollarQuotedFunction(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_fn.up.sql": `
CREATE TABLE fn_t (id INT, v TEXT);
CREATE OR REPLACE FUNCTION fn_touch() RETURNS trigger AS $$
BEGIN
  NEW.v := 'touched; really';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fn_trg BEFORE INSERT ON fn_t FOR EACH ROW EXECUTE FUNCTION fn_touch();
-- comment with ; semicolon
INSERT INTO fn_t (id) VALUES (1);
`,
	})
	require.NoError(t, migrate(context.Background(), db, fsys))
	var v string
	require.NoError(t, db.QueryRow(`SELECT v FROM fn_t WHERE id = 1`).Scan(&v))
	assert.Equal(t, "touched; really", v)
}

// A failing statement after a $$ function rolls back the function too.
func TestEdgeDollarQuotedFunctionRolledBackOnFailure(t *testing.T) {
	db := newTestDB(t)
	err := migrate(context.Background(), db, fsOf(map[string]string{
		"000001_fn.up.sql": `CREATE FUNCTION fn_gone() RETURNS int AS $$ SELECT 1; $$ LANGUAGE sql;
SELECT * FROM does_not_exist;`,
	}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000001_fn.up.sql")
	var n int
	require.NoError(t, db.QueryRow(`SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
		WHERE p.proname = 'fn_gone' AND ns.nspname = current_schema()`).Scan(&n))
	assert.Zero(t, n)
}

// Files containing top-level transaction control are rejected before anything runs.
func TestEdgeEmbeddedTxControlRejected(t *testing.T) {
	for name, body := range map[string]string{
		"begin_commit": "BEGIN; CREATE TABLE tx_t (id INT); COMMIT;",
		"commit_late":  "CREATE TABLE tx_t (id INT); COMMIT; SELECT * FROM does_not_exist;",
		"rollback":     "CREATE TABLE tx_t (id INT);\nrollback",
		"start":        "start transaction;\nCREATE TABLE tx_t (id INT);",
		"end":          "CREATE TABLE tx_t (id INT);\n  END ;",
	} {
		db := newTestDB(t)
		err := migrate(context.Background(), db, fsOf(map[string]string{"000001_tx.up.sql": body}))
		require.Error(t, err, name)
		assert.Contains(t, err.Error(), "000001_tx.up.sql", name)
		assert.False(t, edgeTableExists(t, db, "tx_t"), name)
		assert.False(t, edgeTableExists(t, db, "wb_schema_migrations"), name)
	}
}

// BEGIN/END inside $$ bodies and comments are not transaction control.
func TestEdgeTxControlIgnoredInBodiesAndComments(t *testing.T) {
	assert.False(t, hasTxControl("-- COMMIT;\nCREATE FUNCTION f() RETURNS int AS $$\nBEGIN\nRETURN 1;\nEND;\n$$ LANGUAGE plpgsql;"))
	assert.True(t, hasTxControl("COMMIT"))
}

func TestEdgeEmptyAndCommentOnlyFiles(t *testing.T) {
	db := newTestDB(t)
	require.NoError(t, migrate(context.Background(), db, fsOf(map[string]string{
		"000001_empty.up.sql":   ``,
		"000002_comment.up.sql": `-- nothing here`,
		"000003_ws.up.sql":      "  \n\t\n",
	})))
	assert.Equal(t, []int64{1, 2, 3}, edgeVersions(t, db))
}

// Failure in the middle: earlier versions stay, later never run, rerun after
// fixing the file continues from the failure point.
func TestEdgeFailureThenFixResumes(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	err := migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE r1 (id INT)`,
		"000002_b.up.sql": `INSERT INTO r1 VALUES ('not an int')`,
		"000003_c.up.sql": `CREATE TABLE r3 (id INT)`,
	}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000002_b.up.sql")
	assert.False(t, strings.Contains(err.Error(), "000003_c.up.sql"))
	assert.Equal(t, []int64{1}, edgeVersions(t, db))

	require.NoError(t, migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE r1 (id INT)`,
		"000002_b.up.sql": `INSERT INTO r1 VALUES (2)`,
		"000003_c.up.sql": `CREATE TABLE r3 (id INT)`,
	})))
	assert.Equal(t, []int64{1, 2, 3}, edgeVersions(t, db))
}

// Failure on the very first migration of a fresh schema: the tracking table
// creation is in the same tx, so it is rolled back too.
func TestEdgeFirstMigrationFailsLeavesNoTrackingTable(t *testing.T) {
	db := newTestDB(t)
	err := migrate(context.Background(), db, fsOf(map[string]string{
		"000001_bad.up.sql": `CREATE TABLE x1 (id INT); SELEC 1;`,
	}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000001_bad.up.sql")
	assert.False(t, edgeTableExists(t, db, "x1"))
	assert.False(t, edgeTableExists(t, db, "wb_schema_migrations"))
}

// --- context ---

func TestEdgeContextCanceledBeforeRun(t *testing.T) {
	db := newTestDB(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql": `CREATE TABLE cc (id INT)`,
	}))
	require.Error(t, err)
	assert.Contains(t, err.Error(), "000001_a.up.sql")
	assert.False(t, edgeTableExists(t, db, "cc"))
}

func TestEdgeContextCanceledMidFileRollsBack(t *testing.T) {
	db := newTestDB(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// Cancel only once 000001 is committed, so cancellation always lands in 000002.
	var canceledAt atomic.Int64
	done := make(chan struct{})
	defer func() { <-done }()
	go func() {
		defer close(done)
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			var ok bool
			if err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM wb_schema_migrations WHERE version = 1)`).Scan(&ok); err == nil && ok {
				canceledAt.Store(time.Now().UnixNano())
				cancel()
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		cancel()
	}()
	err := migrate(ctx, db, fsOf(map[string]string{
		"000001_a.up.sql":    `CREATE TABLE mid_a (id INT)`,
		"000002_slow.up.sql": `CREATE TABLE mid_b (id INT); SELECT pg_sleep(30);`,
		"000003_c.up.sql":    `CREATE TABLE mid_c (id INT)`,
	}))
	require.Error(t, err)
	<-done
	require.NotZero(t, canceledAt.Load(), "000001 was never observed as committed")
	assert.Less(t, time.Since(time.Unix(0, canceledAt.Load())), budget(8*time.Second), "cancellation should interrupt pg_sleep")
	assert.Contains(t, err.Error(), "000002_slow.up.sql")
	assert.True(t, edgeTableExists(t, db, "mid_a"))
	assert.False(t, edgeTableExists(t, db, "mid_b"))
	assert.False(t, edgeTableExists(t, db, "mid_c"))
	assert.Equal(t, []int64{1}, edgeVersions(t, db))
}

// --- concurrency ---

// Many runners, many files, each file must apply exactly once. Each file
// appends a row, so a double apply shows as a duplicate.
func TestEdgeConcurrentManyRunnersManyFiles(t *testing.T) {
	db := newTestDB(t)
	db.SetMaxOpenConns(16)
	files := map[string]string{"000001_init.up.sql": `CREATE TABLE cr (v INT)`}
	for i := 2; i <= 12; i++ {
		files[fmt.Sprintf("%06d_m.up.sql", i)] = fmt.Sprintf(`INSERT INTO cr VALUES (%d)`, i)
	}
	fsys := fsOf(files)

	var wg sync.WaitGroup
	errs := make([]error, 8)
	startGate := make(chan struct{})
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			errs[i] = migrate(context.Background(), db, fsys)
		}()
	}
	close(startGate)
	wg.Wait()
	for _, e := range errs {
		require.NoError(t, e)
	}
	got := edgeInts(t, db, `SELECT v FROM cr ORDER BY v`)
	want := []int64{}
	for i := 2; i <= 12; i++ {
		want = append(want, int64(i))
	}
	assert.Equal(t, want, got)
	assert.Len(t, edgeVersions(t, db), 12)
}

// Concurrent runners where one file fails: all runners report the failure,
// the file applies zero times, earlier files exactly once.
func TestEdgeConcurrentWithFailingFile(t *testing.T) {
	db := newTestDB(t)
	fsys := fsOf(map[string]string{
		"000001_a.up.sql":   `CREATE TABLE cf (v INT); INSERT INTO cf VALUES (1)`,
		"000002_bad.up.sql": `INSERT INTO cf VALUES (2); SELECT * FROM does_not_exist`,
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
		require.Error(t, e)
		assert.Contains(t, e.Error(), "000002_bad.up.sql")
	}
	assert.Equal(t, []int64{1}, edgeInts(t, db, `SELECT v FROM cf ORDER BY v`))
	assert.Equal(t, []int64{1}, edgeVersions(t, db))
}
