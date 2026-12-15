package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	_ "github.com/lib/pq"
	"github.com/stretchr/testify/require"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func dsn(extra string) string {
	u := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(env("CI_POSTGRES_USER", "sp_preview"), env("CI_POSTGRES_PASSWORD", "sp_preview_local")),
		Host:   env("CI_POSTGRES_HOST", "localhost") + ":" + env("CI_POSTGRES_PORT", "5432"),
		Path:   env("CI_POSTGRES_DB", "workbench_test"),
	}
	q := url.Values{"sslmode": {"disable"}}
	if extra != "" {
		q.Set("search_path", extra)
	}
	u.RawQuery = q.Encode()
	return u.String()
}

// newTestDB creates an isolated schema and returns a pool whose search_path is
// that schema. The schema is dropped on cleanup.
func newTestDB(t *testing.T) *sql.DB {
	t.Helper()
	admin, err := sql.Open("postgres", dsn(""))
	require.NoError(t, err)
	require.NoError(t, admin.Ping(), "postgres unreachable (set CI_POSTGRES_* env vars)")

	b := make([]byte, 6)
	_, err = rand.Read(b)
	require.NoError(t, err)
	schema := "wb_test_" + hex.EncodeToString(b)
	_, err = admin.Exec(fmt.Sprintf("CREATE SCHEMA %s", schema))
	require.NoError(t, err)

	db, err := sql.Open("postgres", dsn(schema))
	require.NoError(t, err)
	t.Cleanup(func() {
		_ = db.Close()
		_, _ = admin.Exec(fmt.Sprintf("DROP SCHEMA %s CASCADE", schema))
		_ = admin.Close()
	})
	return db
}

// budget scales a wall-clock limit for the race detector, which slows code down.
func budget(d time.Duration) time.Duration {
	if raceEnabled {
		return d * 10
	}
	return d
}
