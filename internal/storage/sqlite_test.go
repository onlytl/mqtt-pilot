package storage

import (
	"path/filepath"
	"testing"
)

func TestOpenPersistsDataWithReservedCharactersInPath(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "pilot #测试%.sqlite3")
	db, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	if _, err := db.ExecContext(ctx, "INSERT INTO connection_folders (name) VALUES (?)", "persisted"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.Close() })

	var value string
	if err := reopened.QueryRowContext(ctx, "SELECT name FROM connection_folders").Scan(&value); err != nil {
		t.Fatal(err)
	}
	if value != "persisted" {
		t.Errorf("stored value = %q, want persisted", value)
	}

	var foreignKeys, busyTimeout int
	const pragmas = "SELECT foreign_keys, timeout FROM pragma_foreign_keys(), pragma_busy_timeout()"
	if err := reopened.QueryRowContext(ctx, pragmas).Scan(&foreignKeys, &busyTimeout); err != nil {
		t.Fatal(err)
	}
	if foreignKeys != 1 || busyTimeout != 5000 {
		t.Errorf("foreign_keys = %d, busy_timeout = %d, want 1 and 5000", foreignKeys, busyTimeout)
	}
}
