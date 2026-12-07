package workspace

import (
	"context"
	"os"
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
	tplSvc := NewTemplates(srcDB)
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
	tplFolder, err := tplSvc.SaveFolder(ctx, TemplateFolder{
		Name: "压测分组",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tplSvc.Save(ctx, PublishTemplate{
		FolderID: tplFolder.ID,
		Name:     "心跳压测",
		Topic:    "sensors/sim",
		Payload:  `{"seq":{{seq}}}`,
		QoS:      1,
		Retained: true,
		Format:   "json",
		Properties: &MessageProperties{
			ResponseTopic:  "sensors/ack",
			UserProperties: []UserProperty{{Key: "mode", Value: "sim"}},
		},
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
	if res.Folders != 1 || res.Connections != 1 || res.TopicFolders != 1 || res.Subscriptions != 1 || res.TemplateFolders != 1 || res.PublishTemplates != 1 {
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
	dstTplCatalog, err := NewTemplates(dstDB).Catalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(dstTplCatalog.Folders) != 1 || dstTplCatalog.Folders[0].Name != "压测分组" {
		t.Fatalf("imported template folder missing: %+v", dstTplCatalog)
	}
	if len(dstTplCatalog.Templates) != 1 || dstTplCatalog.Templates[0].Name != "心跳压测" || !dstTplCatalog.Templates[0].Retained || dstTplCatalog.Templates[0].FolderID != dstTplCatalog.Folders[0].ID || dstTplCatalog.Templates[0].Properties == nil || dstTplCatalog.Templates[0].Properties.ResponseTopic != "sensors/ack" {
		t.Fatalf("imported publish template missing or incomplete: %+v", dstTplCatalog)
	}
}

func TestSaveTextFile(t *testing.T) {
	ctx := t.Context()
	sysSvc := NewSystem(nil, "0.1.0")

	if _, err := sysSvc.SaveTextFile(ctx, SaveFileRequest{Content: "hi"}); err == nil {
		t.Fatal("expected error when saveFilePicker is not configured")
	}

	tempDir := t.TempDir()
	// Verify cancel returns Saved=false with empty Path.
	sysSvc.setSaveFilePicker(func(context.Context, string, string, string) (string, error) {
		return "", nil
	})
	canceledRes, err := sysSvc.SaveTextFile(ctx, SaveFileRequest{
		Title:       "导出",
		DefaultName: "msgs.csv",
		Extension:   "csv",
		Content:     "a,b\n",
	})
	if err != nil {
		t.Fatalf("canceled save failed: %v", err)
	}
	if canceledRes.Saved || canceledRes.Path != "" {
		t.Fatalf("unexpected canceled result: %+v", canceledRes)
	}

	// Verify destination write and automatic extension append when omitted by dialog.
	targetBase := filepath.Join(tempDir, "nested", "messages-out")
	sysSvc.setSaveFilePicker(func(_ context.Context, title, defaultName, ext string) (string, error) {
		if title != "导出筛选消息" || defaultName != "messages.json" || ext != "json" {
			t.Fatalf("unexpected picker args: title=%q defaultName=%q ext=%q", title, defaultName, ext)
		}
		return targetBase, nil
	})
	savedRes, err := sysSvc.SaveTextFile(ctx, SaveFileRequest{
		Title:       "导出筛选消息",
		DefaultName: "messages.json",
		Extension:   ".JSON",
		Content:     `{"count":1}`,
	})
	if err != nil {
		t.Fatalf("save failed: %v", err)
	}
	expectedPath := targetBase + ".json"
	if !savedRes.Saved || savedRes.Path != expectedPath {
		t.Fatalf("unexpected save result: %+v (want path %s)", savedRes, expectedPath)
	}
	raw, err := os.ReadFile(expectedPath)
	if err != nil {
		t.Fatalf("read written export file: %v", err)
	}
	if string(raw) != `{"count":1}` {
		t.Fatalf("unexpected written content: %q", string(raw))
	}
}
