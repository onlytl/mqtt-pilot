package workspace

import (
	"path/filepath"
	"testing"

	"mqtt-pilot/internal/storage"
)

func TestPublishTemplatesCRUDAndCascade(t *testing.T) {
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "tpl.sqlite3")
	db, err := storage.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	conns := NewConnections(db)
	conn, err := conns.SaveConnection(ctx, Connection{
		Name:            "PLC Broker",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	tplSvc := NewTemplates(db)

	if _, err := tplSvc.Save(ctx, PublishTemplate{ConnectionID: conn.ID, Name: "   ", Topic: "a/b"}); err == nil {
		t.Fatal("expected empty template name validation error")
	}
	if _, err := tplSvc.Save(ctx, PublishTemplate{ConnectionID: conn.ID, Name: "Test", Topic: "   "}); err == nil {
		t.Fatal("expected empty topic validation error")
	}

	saved, err := tplSvc.Save(ctx, PublishTemplate{
		ConnectionID: conn.ID,
		Name:         "心跳压测帧",
		Topic:        "factory/line-a/sim",
		Payload:      `{"seq":{{seq}}}`,
		QoS:          1,
		Retained:     true,
		Format:       "json",
	})
	if err != nil {
		t.Fatalf("save template: %v", err)
	}
	if saved.ID <= 0 || !saved.Retained || saved.Format != "json" {
		t.Fatalf("unexpected saved template: %+v", saved)
	}

	saved.Name = "PLC 心跳模拟"
	saved.Format = "plaintext"
	saved.QoS = 2
	updated, err := tplSvc.Save(ctx, saved)
	if err != nil {
		t.Fatalf("update template: %v", err)
	}
	if updated.ID != saved.ID || updated.Name != "PLC 心跳模拟" || updated.Format != "plaintext" || updated.QoS != 2 {
		t.Fatalf("unexpected updated template: %+v", updated)
	}

	list, err := tplSvc.List(ctx, conn.ID)
	if err != nil {
		t.Fatalf("list templates: %v", err)
	}
	if len(list) != 1 || list[0].ID != saved.ID {
		t.Fatalf("unexpected template list: %+v", list)
	}

	if err := tplSvc.Delete(ctx, conn.ID, saved.ID); err != nil {
		t.Fatalf("delete template: %v", err)
	}
	afterDelete, err := tplSvc.List(ctx, conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterDelete) != 0 {
		t.Fatalf("expected 0 templates after delete, got %d", len(afterDelete))
	}

	if _, err := tplSvc.Save(ctx, PublishTemplate{
		ConnectionID: conn.ID,
		Name:         "级联清理测试",
		Topic:        "devices/test",
		Payload:      "ok",
	}); err != nil {
		t.Fatal(err)
	}
	if err := conns.DeleteConnection(ctx, conn.ID); err != nil {
		t.Fatal(err)
	}
	afterCascade, err := tplSvc.List(ctx, conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterCascade) != 0 {
		t.Fatalf("expected cascade delete of templates, got %+v", afterCascade)
	}
}
