// Package store holds the workbench database access layer (Postgres only).
package store

import (
	"database/sql"
	"fmt"
)

// Store wraps the database handle.
type Store struct {
	db *sql.DB
}

// New returns a Store. Only the postgres driver is supported.
func New(db *sql.DB, driverName string) (*Store, error) {
	if driverName != "postgres" {
		return nil, fmt.Errorf("workbench requires postgres, got driver %q", driverName)
	}
	return &Store{db: db}, nil
}
