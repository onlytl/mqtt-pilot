package workspace

import (
	"path/filepath"
	"testing"

	"mqtt-pilot/internal/storage"
)

func TestSystemExportImportAndSupportInfo(t *testing.T) {
	ctx := t.Context()
	srcPath := filepath.Join(t.TempDir(), "src.sqlite3")
	srcDB, err := storage.Open(ctx, srcPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srcDB.Close() })

	connSvc := NewConnections(srcDB)
	subSvc := NewSubscriptions(srcDB)
	sysSvc := NewSystem(srcDB, "0.1.0")

	info := sysSvc.SupportInfo(ctx)
	if info.Version != "0.1.0" || info.OS == "" || info.Arch == "" {
		t.Fatalf("unexpected support info: %+v", info)
	}

	folder, err := connSvc.SaveFolder(ctx, ConnectionFolder{Name: "生产"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := connSvc.SaveConnection(ctx, Connection{
		FolderID:        folder.ID,
		Name:            "主节点",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}
	tf, err := subSvc.SaveFolder(ctx, TopicFolder{ConnectionID: conn.ID, Name: "温湿度"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := subSvc.SaveSubscription(ctx, Subscription{
		ConnectionID: conn.ID,
		FolderID:     tf.ID,
		TopicFilter:  "sensors/+/temp",
		QoS:          1,
		Alias:        "环境温度",
		Enabled:      true,
		Color:        "teal",
	}); err != nil {
		t.Fatal(err)
	}

	exported, err := sysSvc.ExportWorkspace(ctx)
	if err != nil {
		t.Fatal(err)
	}

	dstPath := filepath.Join(t.TempDir(), "dst.sqlite3")
	dstDB, err := storage.Open(ctx, dstPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = dstDB.Close() })

	dstSys := NewSystem(dstDB, "0.1.0")
	res, err := dstSys.ImportWorkspace(ctx, exported)
	if err != nil {
		t.Fatal(err)
	}
	if res.Folders != 1 || res.Connections != 1 || res.TopicFolders != 1 || res.Subscriptions != 1 {
		t.Fatalf("unexpected import counts: %+v", res)
	}

	dstConns, err := NewConnections(dstDB).List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(dstConns.Connections) != 1 || dstConns.Connections[0].FolderID != dstConns.Folders[0].ID {
		t.Fatalf("imported connection folder mapping broken: %+v", dstConns)
	}
	dstSubs, err := NewSubscriptions(dstDB).List(ctx, dstConns.Connections[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(dstSubs.Subscriptions) != 1 || dstSubs.Subscriptions[0].Alias != "环境温度" || !dstSubs.Subscriptions[0].Enabled || dstSubs.Subscriptions[0].Color != "teal" {
		t.Fatalf("imported subscription alias, color, or enabled state missing: %+v", dstSubs)
	}
}
