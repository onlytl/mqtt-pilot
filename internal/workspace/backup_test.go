package workspace

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mqtt-pilot/internal/storage"
)

func setupBackupTestEnv(t *testing.T) (*Backup, *Connections, *Subscriptions, *Templates, func()) {
	t.Helper()
	ctx := context.Background()
	tmpDir := t.TempDir()
	db, err := storage.Open(ctx, filepath.Join(tmpDir, "backup-test.sqlite3"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	conns := NewConnections(db)
	subs := NewSubscriptions(db)
	tpls := NewTemplates(db)
	backup := NewBackup(db, tmpDir, "0.2.1", nil)
	return backup, conns, subs, tpls, func() {
		backup.Close()
		_ = db.Close()
	}
}

func TestBackupCreateRetentionAndDelete(t *testing.T) {
	backup, conns, subs, tpls, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	ctx := context.Background()
	conn, err := conns.SaveConnection(ctx, Connection{
		Name:            "Broker Alpha",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ClientID:        "alpha-1",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       60,
		ConnectTimeout:  10,
		ReconnectPeriod: 5,
		CleanStart:      true,
	})
	if err != nil {
		t.Fatalf("save conn: %v", err)
	}
	if _, err := subs.SaveSubscription(ctx, Subscription{
		ConnectionID: conn.ID,
		TopicFilter:  "sensors/+/temp",
		QoS:          1,
		Enabled:      true,
	}); err != nil {
		t.Fatalf("save sub: %v", err)
	}
	if _, err := tpls.Save(ctx, PublishTemplate{
		Name:    "Heartbeat",
		Topic:   "devices/hb",
		Payload: `{"ok":true}`,
		QoS:     1,
		Format:  "json",
	}); err != nil {
		t.Fatalf("save template: %v", err)
	}

	// Create 4 distinct backups with small delays so timestamps/filenames order cleanly.
	var ids []string
	for i := 0; i < 4; i++ {
		rec, err := backup.CreateNow(ctx, `{"settings":{"language":"zh-CN"}}`)
		if err != nil {
			t.Fatalf("create backup %d: %v", i, err)
		}
		if rec.Connections != 1 || rec.Subscriptions != 1 || rec.PublishTemplates != 1 || !rec.HasClientData {
			t.Fatalf("unexpected backup record summary: %+v", rec)
		}
		ids = append(ids, rec.ID)
		time.Sleep(15 * time.Millisecond)
	}

	// Apply MaxCount = 2 pruning and verify only 2 newest survive.
	ov, err := backup.SavePolicy(ctx, BackupPolicy{
		AutoEnabled:     true,
		IntervalMinutes: 60,
		MaxCount:        2,
		MaxTotalSizeMB:  50,
	})
	if err != nil {
		t.Fatalf("save policy: %v", err)
	}
	if ov.TotalCount != 2 {
		t.Fatalf("expected 2 surviving records after MaxCount=2 prune, got %d", ov.TotalCount)
	}
	if ov.Records[0].ID != ids[3] || ov.Records[1].ID != ids[2] {
		t.Fatalf("expected newest 2 backups preserved, got %+v", ov.Records)
	}

	// Reject path traversal on Delete & Restore.
	if _, err := backup.Delete(ctx, "../backup-policy"); err == nil {
		t.Fatal("expected Delete with path traversal to fail")
	}
	if _, err := backup.Restore(ctx, `..\outside`, "replace"); err == nil {
		t.Fatal("expected Restore with path traversal to fail")
	}

	// Delete older surviving backup.
	afterDel, err := backup.Delete(ctx, ids[2])
	if err != nil {
		t.Fatalf("delete backup: %v", err)
	}
	if afterDel.TotalCount != 1 || afterDel.Records[0].ID != ids[3] {
		t.Fatalf("unexpected overview after delete: %+v", afterDel)
	}
}

func TestBackupAutoDedupAndSizeCap(t *testing.T) {
	backup, conns, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	ctx := context.Background()
	if _, err := conns.SaveConnection(ctx, Connection{
		Name:            "Broker Auto",
		BrokerURL:       "mqtt://localhost",
		Port:            1883,
		ClientID:        "auto-1",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       60,
		ConnectTimeout:  10,
		ReconnectPeriod: 5,
		CleanStart:      true,
	}); err != nil {
		t.Fatalf("save conn: %v", err)
	}

	// Run auto-backup when due and no existing backup exists.
	backup.runAutoBackupCheckIfDue(ctx)
	ov1, err := backup.Overview(ctx)
	if err != nil || ov1.TotalCount != 1 || ov1.Records[0].Trigger != "auto" {
		t.Fatalf("expected 1 auto backup, got ov=%+v err=%v", ov1, err)
	}

	// Even if previous backup timestamp is old enough, unchanged workspace hash skips duplicate snapshot.
	backup.mu.Lock()
	backup.mu.Unlock()
	oldTime := time.Now().Add(-48 * time.Hour)
	_ = oldTime
	// Directly test createBackupLocked skipIfUnchanged=true:
	backup.mu.Lock()
	_, _, createdAgain, err := backup.createBackupLocked(ctx, "auto", "", true, true)
	backup.mu.Unlock()
	if err != nil {
		t.Fatalf("createBackupLocked dedup check: %v", err)
	}
	if createdAgain {
		t.Fatal("expected unchanged workspace to skip duplicate auto backup")
	}

	// Mutate DB -> next auto backup creates a new record.
	if _, err := conns.SaveConnection(ctx, Connection{
		Name:            "Broker Auto 2",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1884,
		ClientID:        "auto-2",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       60,
		ConnectTimeout:  10,
		ReconnectPeriod: 5,
		CleanStart:      true,
	}); err != nil {
		t.Fatalf("save conn 2: %v", err)
	}
	time.Sleep(15 * time.Millisecond)
	backup.mu.Lock()
	rec2, ov2, createdNew, err := backup.createBackupLocked(ctx, "auto", "", true, true)
	backup.mu.Unlock()
	if err != nil || !createdNew || ov2.TotalCount != 2 {
		t.Fatalf("expected new backup after DB change, created=%v ov=%+v err=%v", createdNew, ov2, err)
	}

	// Create an oversized dummy snapshot older than rec2 so MaxTotalSizeMB=1 prunes it while keeping newest.
	bigOld := filepath.Join(backup.backupDir(), "mqtt-pilot-backup-20200101-000000-000-manual.json")
	bigPayload := `{"schemaVersion":2,"backupId":"mqtt-pilot-backup-20200101-000000-000-manual","createdAt":"2020-01-01T00:00:00Z","createdAtMs":1577836800000,"trigger":"manual","workspace":{"schemaVersion":1,"connections":[]},"padding":"` + strings.Repeat("A", 1200*1024) + `"}`
	if err := os.WriteFile(bigOld, []byte(bigPayload), 0o644); err != nil {
		t.Fatalf("write oversized backup: %v", err)
	}

	afterSizePrune, err := backup.SavePolicy(ctx, BackupPolicy{
		AutoEnabled:     true,
		IntervalMinutes: 60,
		MaxCount:        20,
		MaxTotalSizeMB:  1,
	})
	if err != nil {
		t.Fatalf("save policy with size cap: %v", err)
	}
	for _, r := range afterSizePrune.Records {
		if r.ID == "mqtt-pilot-backup-20200101-000000-000-manual" {
			t.Fatal("expected oversized oldest backup to be pruned by MaxTotalSizeMB=1")
		}
	}
	if afterSizePrune.Records[0].ID != rec2.ID {
		t.Fatalf("expected newest backup %s preserved, got %+v", rec2.ID, afterSizePrune.Records)
	}
}

func TestBackupRestoreReplaceAndMerge(t *testing.T) {
	backup, conns, _, tpls, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	ctx := context.Background()
	_, err := conns.SaveConnection(ctx, Connection{
		Name:            "Original Broker",
		BrokerURL:       "mqtt://10.0.0.1",
		Port:            1883,
		ClientID:        "orig-1",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       60,
		ConnectTimeout:  10,
		ReconnectPeriod: 5,
		CleanStart:      true,
	})
	if err != nil {
		t.Fatalf("save orig conn: %v", err)
	}
	if _, err := tpls.Save(ctx, PublishTemplate{
		Name:    "Orig Tpl",
		Topic:   "orig/topic",
		Payload: "1",
		QoS:     0,
		Format:  "plaintext",
	}); err != nil {
		t.Fatalf("save orig tpl: %v", err)
	}

	snap, err := backup.CreateNow(ctx, `{"settings":{"language":"en-US"}}`)
	if err != nil {
		t.Fatalf("create backup: %v", err)
	}

	// Mutate database: add another connection so DB differs from snap.
	if _, err := conns.SaveConnection(ctx, Connection{
		Name:            "Temporary Extra",
		BrokerURL:       "mqtt://10.0.0.9",
		Port:            1883,
		ClientID:        "extra-1",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       60,
		ConnectTimeout:  10,
		ReconnectPeriod: 5,
		CleanStart:      true,
	}); err != nil {
		t.Fatalf("save extra conn: %v", err)
	}

	// Overwrite restore should create a pre-restore backup and restore exact original connection count.
	time.Sleep(15 * time.Millisecond)
	res, err := backup.Restore(ctx, snap.ID, "replace")
	if err != nil {
		t.Fatalf("replace restore: %v", err)
	}
	if res.Connections != 1 || res.PublishTemplates != 1 {
		t.Fatalf("expected 1 conn and 1 template restored, got %+v", res)
	}
	if res.PreRestoreBackupID == "" {
		t.Fatal("expected pre-restore safety backup to be created on replace restore")
	}
	if !strings.Contains(res.ClientDataJSON, `"language": "en-US"`) {
		t.Fatalf("expected clientDataJson preserved, got %q", res.ClientDataJSON)
	}

	cat, err := conns.List(ctx)
	if err != nil {
		t.Fatalf("list conns: %v", err)
	}
	if len(cat.Connections) != 1 || cat.Connections[0].Name != "Original Broker" {
		t.Fatalf("expected only Original Broker after replace restore, got %+v", cat.Connections)
	}

	// Merge restore appends snapshot data without clearing existing connections.
	mergeRes, err := backup.Restore(ctx, snap.ID, "merge")
	if err != nil {
		t.Fatalf("merge restore: %v", err)
	}
	if mergeRes.PreRestoreBackupID != "" {
		t.Fatalf("did not expect pre-restore backup in merge mode, got %s", mergeRes.PreRestoreBackupID)
	}
	catAfterMerge, err := conns.List(ctx)
	if err != nil {
		t.Fatalf("list conns after merge: %v", err)
	}
	if len(catAfterMerge.Connections) != 2 {
		t.Fatalf("expected 2 connections after merge restore, got %d", len(catAfterMerge.Connections))
	}
}

func saveTestBackupConnection(t *testing.T, conns *Connections, name string) Connection {
	t.Helper()
	conn, err := conns.SaveConnection(context.Background(), Connection{
		Name: name, BrokerURL: "mqtt://localhost", ClientID: name,
		ProtocolVersion: "5.0", AuthType: "none", CleanStart: true,
	})
	if err != nil {
		t.Fatalf("save connection: %v", err)
	}
	return conn
}

func TestBackupReplaceAbortsWhenSafetySnapshotCannotBeWritten(t *testing.T) {
	backup, conns, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()
	ctx := context.Background()
	saveTestBackupConnection(t, conns, "original")
	snapshot, err := backup.CreateNow(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	current := saveTestBackupConnection(t, conns, "unsaved-changes")
	if err := os.Chmod(backup.backupDir(), 0o555); err != nil {
		t.Skipf("cannot set backup directory read-only: %v", err)
	}
	defer os.Chmod(backup.backupDir(), 0o755)
	probe, err := os.CreateTemp(backup.backupDir(), "probe-*")
	if err == nil {
		_ = probe.Close()
		_ = os.Remove(probe.Name())
		t.Skip("this runtime permits writes to a read-only directory")
	}
	called := false
	backup.hooks.OnBeforeReplace = func() func() {
		called = true
		return nil
	}
	if _, err := backup.Restore(ctx, snapshot.ID, "replace"); err == nil {
		t.Fatal("replace should fail if its safety snapshot cannot be written")
	}
	if called {
		t.Fatal("restore tore down live sessions even though it aborted")
	}
	catalog, err := conns.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Connections) != 2 || catalog.Connections[1].ID != current.ID {
		t.Fatalf("replace modified current connections: %+v", catalog.Connections)
	}
}

func TestBackupRestoreRemapsAutomationRuleScopes(t *testing.T) {
	for _, mode := range []string{"merge", "replace"} {
		t.Run(mode, func(t *testing.T) {
			backup, conns, _, _, cleanup := setupBackupTestEnv(t)
			defer cleanup()
			ctx := context.Background()
			padding := saveTestBackupConnection(t, conns, "padding")
			source := saveTestBackupConnection(t, conns, "source")
			if err := conns.DeleteConnection(ctx, padding.ID); err != nil {
				t.Fatal(err)
			}
			clientData := fmt.Sprintf(`{"settings":{"language":"en-US"},"automationRules":[
				{"id":"scoped","connectionId":%d},
				{"id":"global","connectionId":null},
				{"id":"orphan","connectionId":9999},
				{"id":"invalid","connectionId":"%d"},
				{"id":"missing"}
			]}`, source.ID, source.ID)
			snapshot, err := backup.CreateNow(ctx, clientData)
			if err != nil {
				t.Fatal(err)
			}
			if err := conns.DeleteConnection(ctx, source.ID); err != nil {
				t.Fatal(err)
			}
			saveTestBackupConnection(t, conns, "unrelated-1")
			unrelated := saveTestBackupConnection(t, conns, "unrelated-2")
			if unrelated.ID != source.ID {
				t.Fatalf("test requires source ID reuse: %d != %d", unrelated.ID, source.ID)
			}

			result, err := backup.Restore(ctx, snapshot.ID, mode)
			if err != nil {
				t.Fatal(err)
			}
			catalog, err := conns.List(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var newID int64
			for _, conn := range catalog.Connections {
				if conn.Name == "source" {
					newID = conn.ID
				}
			}
			if newID == 0 || newID == source.ID {
				t.Fatalf("restore must assign a different source ID; got %d, previously %d", newID, source.ID)
			}
			var restored struct {
				Settings map[string]string `json:"settings"`
				Rules    []struct {
					ID           string `json:"id"`
					ConnectionID *int64 `json:"connectionId"`
				} `json:"automationRules"`
			}
			if err := json.Unmarshal([]byte(result.ClientDataJSON), &restored); err != nil {
				t.Fatal(err)
			}
			if len(restored.Rules) != 2 || restored.Rules[0].ID != "scoped" ||
				restored.Rules[0].ConnectionID == nil || *restored.Rules[0].ConnectionID != newID ||
				restored.Rules[1].ID != "global" || restored.Rules[1].ConnectionID != nil ||
				restored.Settings["language"] != "en-US" {
				t.Fatalf("unexpected restored client data: %s", result.ClientDataJSON)
			}
		})
	}
}
