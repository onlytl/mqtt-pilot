package workspace

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"mqtt-pilot/internal/storage"
)

func TestGlobalPublishTemplatesCRUDAndSurviveConnectionDelete(t *testing.T) {
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "tpl_global.sqlite3")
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

	if _, err := tplSvc.Save(ctx, PublishTemplate{Name: "   ", Topic: "a/b"}); err == nil {
		t.Fatal("expected empty template name validation error")
	}
	if _, err := tplSvc.Save(ctx, PublishTemplate{Name: "Test", Topic: "   "}); err == nil {
		t.Fatal("expected empty topic validation error")
	}

	expiry := 30
	saved, err := tplSvc.Save(ctx, PublishTemplate{
		Name:     "心跳压测帧",
		Topic:    "factory/line-a/sim",
		Payload:  `{"seq":{{seq}}}`,
		QoS:      1,
		Retained: true,
		Format:   "json",
		Properties: &MessageProperties{
			MessageExpiryInterval: &expiry,
			ResponseTopic:         "factory/line-a/ack",
			CorrelationData:       "{{uuid}}",
			UserProperties:        []UserProperty{{Key: "env", Value: "prod"}},
		},
	})
	if err != nil {
		t.Fatalf("save template: %v", err)
	}
	if saved.ID <= 0 || !saved.Retained || saved.Format != "json" || saved.Properties == nil || saved.Properties.ResponseTopic != "factory/line-a/ack" {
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

	list, err := tplSvc.List(ctx)
	if err != nil {
		t.Fatalf("list templates: %v", err)
	}
	if len(list) != 1 || list[0].ID != saved.ID || list[0].Properties == nil || len(list[0].Properties.UserProperties) != 1 {
		t.Fatalf("unexpected template list: %+v", list)
	}

	if err := tplSvc.Delete(ctx, saved.ID); err != nil {
		t.Fatalf("delete template: %v", err)
	}
	afterDelete, err := tplSvc.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterDelete) != 0 {
		t.Fatalf("expected 0 templates after delete, got %d", len(afterDelete))
	}

	rootFolder, err := tplSvc.SaveFolder(ctx, TemplateFolder{Name: "全局共享组"})
	if err != nil {
		t.Fatalf("save folder: %v", err)
	}
	kept, err := tplSvc.Save(ctx, PublishTemplate{
		FolderID: rootFolder.ID,
		Name:     "跨连接保留测试",
		Topic:    "devices/test",
		Payload:  "ok",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Deleting a connection must NOT delete global templates or folders
	if err := conns.DeleteConnection(ctx, conn.ID); err != nil {
		t.Fatal(err)
	}
	afterConnDelete, err := tplSvc.Catalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterConnDelete.Folders) != 1 || len(afterConnDelete.Templates) != 1 || afterConnDelete.Templates[0].ID != kept.ID {
		t.Fatalf("expected global templates to survive connection delete, got %+v", afterConnDelete)
	}
}

func TestGlobalTemplateFoldersReorderMoveBatchDeleteExportImport(t *testing.T) {
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "tpl_reorder.sqlite3")
	db, err := storage.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	tplSvc := NewTemplates(db)

	// 1. Folder CRUD & cycle prevention
	parentFolder, err := tplSvc.SaveFolder(ctx, TemplateFolder{Name: "Line A"})
	if err != nil {
		t.Fatal(err)
	}
	childFolder, err := tplSvc.SaveFolder(ctx, TemplateFolder{ParentID: parentFolder.ID, Name: "Telemetry"})
	if err != nil {
		t.Fatal(err)
	}
	otherFolder, err := tplSvc.SaveFolder(ctx, TemplateFolder{Name: "Commands"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tplSvc.SaveFolder(ctx, TemplateFolder{
		ID:       parentFolder.ID,
		ParentID: childFolder.ID,
		Name:     "Line A",
	}); err == nil {
		t.Fatal("expected cycle move rejection")
	}

	alias := 3
	tpl1, err := tplSvc.Save(ctx, PublishTemplate{
		FolderID: childFolder.ID,
		Name:     "Temp Sensor",
		Topic:    "line-a/temp",
		Payload:  `{"v":25}`,
		QoS:      1,
		Format:   "json",
		Properties: &MessageProperties{
			TopicAlias:     &alias,
			ResponseTopic:  "line-a/reply",
			UserProperties: []UserProperty{{Key: "site", Value: "sz"}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	tpl2, err := tplSvc.Save(ctx, PublishTemplate{
		FolderID: 0,
		Name:     "Ping Cmd",
		Topic:    "line-a/cmd",
		Payload:  "PING",
		QoS:      0,
		Format:   "plaintext",
	})
	if err != nil {
		t.Fatal(err)
	}
	tpl3, err := tplSvc.Save(ctx, PublishTemplate{
		FolderID: 0,
		Name:     "Reboot Cmd",
		Topic:    "line-a/cmd/reboot",
		Payload:  "REBOOT",
		QoS:      1,
		Format:   "plaintext",
	})
	if err != nil {
		t.Fatal(err)
	}

	// 2. Reorder folders & entries (drag-and-drop backing service)
	if err := tplSvc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "folder",
		ID:             parentFolder.ID,
		TargetParentID: childFolder.ID,
		OrderedIDs:     []int64{parentFolder.ID},
	}); err == nil {
		t.Fatal("expected Reorder to reject moving folder into descendant")
	}

	if err := tplSvc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "folder",
		ID:             otherFolder.ID,
		TargetParentID: 0,
		OrderedIDs:     []int64{otherFolder.ID, parentFolder.ID},
	}); err != nil {
		t.Fatalf("reorder folders: %v", err)
	}

	// Move tpl2 into otherFolder and reverse root templates order
	if err := tplSvc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "entry",
		ID:             tpl2.ID,
		TargetParentID: otherFolder.ID,
		OrderedIDs:     []int64{tpl2.ID},
	}); err != nil {
		t.Fatalf("reorder template into folder: %v", err)
	}
	if err := tplSvc.Reorder(ctx, ReorderNodeRequest{
		Kind:           "entry",
		ID:             tpl3.ID,
		TargetParentID: 0,
		OrderedIDs:     []int64{tpl3.ID},
	}); err != nil {
		t.Fatalf("reorder template at root: %v", err)
	}

	catAfterReorder, err := tplSvc.Catalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if catAfterReorder.Folders[0].ID != otherFolder.ID || catAfterReorder.Folders[0].Position != 0 {
		t.Fatalf("expected otherFolder first after reorder, got %+v", catAfterReorder.Folders)
	}
	foundTpl2Folder := int64(-1)
	for _, tpl := range catAfterReorder.Templates {
		if tpl.ID == tpl2.ID {
			foundTpl2Folder = tpl.FolderID
		}
	}
	if foundTpl2Folder != otherFolder.ID {
		t.Fatalf("expected tpl2 moved to otherFolder (%d), got %d", otherFolder.ID, foundTpl2Folder)
	}

	// 3. MoveToFolder batch
	moved, err := tplSvc.MoveToFolder(ctx, MoveTemplatesRequest{
		TemplateIDs:    []int64{tpl2.ID, tpl3.ID},
		TargetFolderID: parentFolder.ID,
	})
	if err != nil || moved != 2 {
		t.Fatalf("move to folder failed: moved=%d err=%v", moved, err)
	}

	// 4. Export selected subset (must include ancestor folders parentFolder & childFolder)
	rawSubset, err := tplSvc.ExportBundle(ctx, []int64{tpl1.ID})
	if err != nil {
		t.Fatalf("export subset: %v", err)
	}
	var parsedSubset templateExportBundle
	if err := json.Unmarshal([]byte(rawSubset), &parsedSubset); err != nil {
		t.Fatal(err)
	}
	if len(parsedSubset.Templates) != 1 || len(parsedSubset.Folders) != 2 {
		t.Fatalf("unexpected subset bundle: folders=%d templates=%d", len(parsedSubset.Folders), len(parsedSubset.Templates))
	}

	// Import into second DB verifying bundle + bare array import
	db2Path := filepath.Join(t.TempDir(), "tpl_imp.sqlite3")
	db2, err := storage.Open(ctx, db2Path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db2.Close() })
	tplSvc2 := NewTemplates(db2)

	impRes, err := tplSvc2.ImportBundle(ctx, 0, rawSubset)
	if err != nil {
		t.Fatalf("import bundle: %v", err)
	}
	if impRes.Folders != 2 || impRes.Templates != 1 {
		t.Fatalf("unexpected import result: %+v", impRes)
	}

	arrImpRes, err := tplSvc2.ImportBundle(ctx, 0, `[{"name":"ArrayTpl","topic":"arr/topic","payload":"hi","qos":1,"format":"plaintext"}]`)
	if err != nil {
		t.Fatalf("import bare array: %v", err)
	}
	if arrImpRes.Folders != 0 || arrImpRes.Templates != 1 {
		t.Fatalf("unexpected bare array import result: %+v", arrImpRes)
	}

	// 5. DeleteFolder promotes child templates to parent (parentFolder)
	if err := tplSvc.DeleteFolder(ctx, childFolder.ID); err != nil {
		t.Fatalf("delete child folder: %v", err)
	}
	srcCat, err := tplSvc.Catalog(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(srcCat.Folders) != 2 {
		t.Fatalf("expected 2 folders left after DeleteFolder, got %d", len(srcCat.Folders))
	}
	for _, tpl := range srcCat.Templates {
		if tpl.ID == tpl1.ID && tpl.FolderID != parentFolder.ID {
			t.Fatalf("expected tpl1 promoted to parentFolder (%d), got %d", parentFolder.ID, tpl.FolderID)
		}
	}

	// 6. BatchDelete
	delCount, err := tplSvc.BatchDelete(ctx, []int64{tpl1.ID, tpl2.ID, tpl3.ID})
	if err != nil || delCount != 3 {
		t.Fatalf("batch delete failed: count=%d err=%v", delCount, err)
	}
	afterBatchDel, err := tplSvc.List(ctx)
	if err != nil || len(afterBatchDel) != 0 {
		t.Fatalf("expected 0 templates after batch delete, got %+v err=%v", afterBatchDel, err)
	}
}
