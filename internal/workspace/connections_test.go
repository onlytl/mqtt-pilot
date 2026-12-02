package workspace

import (
	"context"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"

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
		Name:            "本地 Broker",
		BrokerURL:       "127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
		FolderID:        child.ID,
		AuthType:        "basic",
		Username:        "pilot",
		Password:        "secret123",
		KeepAlive:       45,
		ConnectTimeout:  15,
		AutoReconnect:   true,
		ReconnectPeriod: 6,
		Notes:           "本地开发连接",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(connection.ClientID, "mqtt-pilot-") {
		t.Fatalf("unexpected generated client ID %q", connection.ClientID)
	}
	if connection.BrokerURL != "mqtt://127.0.0.1" {
		t.Fatalf("unexpected normalized brokerUrl %q", connection.BrokerURL)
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
	connection.BrokerURL = "wss://broker.example.com/mqtt"
	connection.Port = 8084
	connection.AuthType = "cert"
	connection.CACertPath = "/etc/certs/ca.crt"
	connection.ClientCertPath = "/etc/certs/client.crt"
	connection.ClientKeyPath = "/etc/certs/client.key"
	connection.AutoReconnect = false
	connection.ReconnectPeriod = 12
	saved, err := service.SaveConnection(ctx, connection)
	if err != nil {
		t.Fatal(err)
	}
	if !saved.TLSEnabled {
		t.Fatal("expected wss protocol to enable TLS")
	}
	connection.TLSEnabled = true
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

func TestConnectionTestReturnsErrorForUnreachableBroker(t *testing.T) {
	// Reserve an ephemeral unused port by listening and closing immediately.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	service := NewConnections(nil)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()

	err = service.TestConnection(ctx, Connection{
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            port,
		ProtocolVersion: "5.0",
		ConnectTimeout:  2,
	})
	if err == nil {
		t.Fatal("expected TestConnection to fail for closed port")
	}

	err = service.TestConnection(ctx, Connection{
		BrokerURL:       "mqtts://127.0.0.1",
		Port:            port,
		ProtocolVersion: "3.1.1",
		AuthType:        "cert",
		CACertPath:      filepath.Join(t.TempDir(), "missing-ca.pem"),
		ConnectTimeout:  2,
	})
	if err == nil || !strings.Contains(err.Error(), "CA") {
		t.Fatalf("expected missing CA cert error, got: %v", err)
	}
}
