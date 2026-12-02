package storage

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite" // Register the pure Go database/sql driver.
)

// Open opens or creates a SQLite database at path and applies pending migrations.
// The caller must close the database.
func Open(ctx context.Context, path string) (*sql.DB, error) {
	absolutePath, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("resolve SQLite database path: %w", err)
	}

	// SQLite accepts Windows drive paths as file:///C:/..., with the path URL-escaped.
	uriPath := filepath.ToSlash(absolutePath)
	if !strings.HasPrefix(uriPath, "/") {
		uriPath = "/" + uriPath
	}
	// Keep connection-scoped settings in the URI so they apply after reconnects.
	options := url.Values{"_busy_timeout": {"5000"}, "_foreign_keys": {"1"}}
	dsn := url.URL{Scheme: "file", Path: uriPath, RawQuery: options.Encode()}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, fmt.Errorf("open SQLite database: %w", err)
	}
	// SQLite allows one writer at a time. Share one pooled connection in this app.
	db.SetMaxOpenConns(1)

	// WAL persists in the database. Reading the returned mode confirms it took effect.
	var mode string
	if err := db.QueryRowContext(ctx, "PRAGMA journal_mode = WAL").Scan(&mode); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize SQLite journal: %w", err)
	}
	if mode != "wal" {
		db.Close()
		return nil, fmt.Errorf("enable SQLite WAL: got journal mode %q", mode)
	}
	if err := migrate(ctx, db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
