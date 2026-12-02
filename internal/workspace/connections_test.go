package workspace

import (
	"path/filepath"
	"testing"

	"mqtt-pilot/internal/storage"
)

func TestConnectionTreePersistsAndPreservesFolderContents(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "workspace.sqlite3")
	db, err := storage.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	service := NewConnections(db)
	parent, err := service.SaveFolder(ctx, ConnectionFolder{Name: "开发环境"})
	if err != nil {
		t.Fatal(err)
	}
	child, err := service.SaveFolder(ctx, ConnectionFolder{Name: "本机", ParentID: parent.ID})
	if err != nil {
		t.Fatal(err)
	}
	connection, err := service.SaveConnection(ctx, Connection{
		Name: "本地 Broker", BrokerURL: "mqtt://localhost", ProtocolVersion: "5.0", FolderID: child.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if connection.ClientID == "" {
		t.Fatal("missing generated client ID")
	}
	if _, err := service.SaveFolder(ctx, ConnectionFolder{ID: parent.ID, Name: parent.Name, ParentID: child.ID}); err == nil {
		t.Fatal("moving a folder under its child created a cycle")
	}
	if err := service.DeleteFolder(ctx, child.ID); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := storage.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	service = NewConnections(reopened)
	catalog, err := service.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Folders) != 1 || catalog.Folders[0] != parent {
		t.Fatalf("unexpected folder snapshot: %+v", catalog.Folders)
	}
	connection.FolderID = parent.ID
	if len(catalog.Connections) != 1 || catalog.Connections[0] != connection {
		t.Fatalf("connection was not moved and preserved: %+v", catalog.Connections)
	}

	connection.Name = "已更新的 Broker"
	connection.FolderID = 0
	connection.ProtocolVersion = "3.1.1"
	if _, err := service.SaveConnection(ctx, connection); err != nil {
		t.Fatal(err)
	}
	catalog, err = service.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Connections) != 1 || catalog.Connections[0] != connection {
		t.Fatalf("connection edit or root move did not persist: %+v", catalog.Connections)
	}
	if err := service.DeleteConnection(ctx, connection.ID); err != nil {
		t.Fatal(err)
	}
	catalog, err = service.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Connections) != 0 {
		t.Fatalf("connection was not deleted: %+v", catalog.Connections)
	}
}
