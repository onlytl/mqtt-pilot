package workspace

import (
	"context"
	"net"
	"path/filepath"
	"reflect"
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
	if len(catalog.Connections) != 1 || !reflect.DeepEqual(catalog.Connections[0], connection) {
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
	if len(catalog.Connections) != 1 || !reflect.DeepEqual(catalog.Connections[0], connection) {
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

func TestConnectionsReorderFoldersAndEntries(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "reorder.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewConnections(db)
	fA, err := svc.SaveFolder(ctx, ConnectionFolder{Name: "A"})
	if err != nil {
		t.Fatal(err)
	}
	fB, err := svc.SaveFolder(ctx, ConnectionFolder{Name: "B"})
	if err != nil {
		t.Fatal(err)
	}
	c1, err := svc.SaveConnection(ctx, Connection{Name: "First", BrokerURL: "mqtt://127.0.0.1", FolderID: fA.ID})
	if err != nil {
		t.Fatal(err)
	}
	c2, err := svc.SaveConnection(ctx, Connection{Name: "Second", BrokerURL: "mqtt://127.0.0.2", FolderID: fA.ID})
	if err != nil {
		t.Fatal(err)
	}

	// Reorder entries within folder A: Second before First.
	if err := svc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "entry",
		ID:             c2.ID,
		TargetParentID: fA.ID,
		OrderedIDs:     []int64{c2.ID, c1.ID},
	}); err != nil {
		t.Fatal(err)
	}
	inFolderA, err := svc.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(inFolderA.Connections) != 2 || inFolderA.Connections[0].ID != c2.ID || inFolderA.Connections[1].ID != c1.ID {
		t.Fatalf("unexpected intra-folder connection order: %+v", inFolderA.Connections)
	}

	// Move c1 into folder B, and reorder folders B before A.
	if err := svc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "entry",
		ID:             c1.ID,
		TargetParentID: fB.ID,
		OrderedIDs:     []int64{c1.ID},
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "folder",
		ID:             fB.ID,
		TargetParentID: 0,
		OrderedIDs:     []int64{fB.ID, fA.ID},
	}); err != nil {
		t.Fatal(err)
	}

	// Reject folder self-cycle.
	if err := svc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "folder",
		ID:             fA.ID,
		TargetParentID: fA.ID,
		OrderedIDs:     []int64{fA.ID},
	}); err == nil {
		t.Fatal("expected self-parent folder reorder to fail")
	}

	catalog, err := svc.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Folders) != 2 || catalog.Folders[0].ID != fB.ID || catalog.Folders[1].ID != fA.ID {
		t.Fatalf("unexpected folder order: %+v", catalog.Folders)
	}
	byID := make(map[int64]Connection, len(catalog.Connections))
	for _, item := range catalog.Connections {
		byID[item.ID] = item
	}
	if byID[c1.ID].FolderID != fB.ID || byID[c1.ID].Position != 0 || byID[c2.ID].FolderID != fA.ID || byID[c2.ID].Position != 0 {
		t.Fatalf("unexpected moved connections: %+v", catalog.Connections)
	}
}

func TestConnectionsSessionAndWillPersistenceAndValidation(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "lwt.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	svc := NewConnections(db)

	if _, err := svc.SaveConnection(ctx, Connection{
		Name:        "Missing Will Topic",
		BrokerURL:   "mqtt://127.0.0.1",
		WillEnabled: true,
		WillTopic:   "   ",
	}); err == nil {
		t.Fatal("expected WillEnabled with empty WillTopic to fail validation")
	}

	saved, err := svc.SaveConnection(ctx, Connection{
		Name:                  "LWT Node",
		BrokerURL:             "mqtt://127.0.0.1",
		ProtocolVersion:       "5.0",
		CleanStart:            false,
		SessionExpiryInterval: 7200,
		WillEnabled:           true,
		WillTopic:             "  devices/node1/lwt  ",
		WillPayload:           `{"status":"offline"}`,
		WillQoS:               1,
		WillRetained:          true,
		WillDelayInterval:     20,
	})
	if err != nil {
		t.Fatal(err)
	}
	if saved.CleanStart || saved.SessionExpiryInterval != 7200 || !saved.WillEnabled ||
		saved.WillTopic != "devices/node1/lwt" || saved.WillPayload != `{"status":"offline"}` ||
		saved.WillQoS != 1 || !saved.WillRetained || saved.WillDelayInterval != 20 {
		t.Fatalf("unexpected saved session/LWT fields: %+v", saved)
	}

	catalog, err := svc.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Connections) != 1 || !reflect.DeepEqual(catalog.Connections[0], saved) {
		t.Fatalf("listed connection did not match saved LWT profile: %+v", catalog.Connections)
	}
}
