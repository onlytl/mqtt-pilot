package workspace

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"mqtt-pilot/internal/mqttclient"
	"mqtt-pilot/internal/storage"
)

func TestSystemSupportInfoStorageMaintenanceAndSanitizedExport(t *testing.T) {
	ctx := t.Context()
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "pilot.sqlite3")
	db, err := storage.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	connSvc := NewConnections(db)
	c1, err := connSvc.SaveConnection(ctx, Connection{
		Name:            "Prod GW",
		BrokerURL:       "wss://gw.example.com/mqtt",
		Port:            8084,
		ProtocolVersion: "5.0",
		AuthType:        "basic",
		Username:        "ops-user",
		Password:        "super-secret-pwd",
		WSHeaders: []UserProperty{
			{Key: "Authorization", Value: "Bearer secret-jwt"},
			{Key: "X-Client-Region", Value: "ap-east"},
		},
		ConnectUserProperties: []UserProperty{
			{Key: "apiToken", Value: "tok_999"},
			{Key: "env", Value: "prod"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	c2, err := connSvc.SaveConnection(ctx, Connection{
		Name:            "Local",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	subSvc := NewSubscriptions(db)
	if _, err := subSvc.SaveSubscription(ctx, Subscription{
		ConnectionID: c1.ID,
		TopicFilter:  "devices/#",
		QoS:          1,
		Enabled:      true,
	}); err != nil {
		t.Fatal(err)
	}

	rt := NewMQTT(db, nil, nil)
	nowMs := time.Now().UnixMilli()
	oldMs := time.Now().Add(-40 * 24 * time.Hour).UnixMilli()
	if _, err := rt.insertMessage(ctx, Message{
		ConnectionID: c1.ID, Topic: "devices/1/old", Payload: "old", Direction: "received", TimestampMs: oldMs,
	}, []byte("old")); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.insertMessage(ctx, Message{
		ConnectionID: c1.ID, Topic: "devices/1/new", Payload: "new", Direction: "received", TimestampMs: nowMs,
	}, []byte("new")); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.insertMessage(ctx, Message{
		ConnectionID: c2.ID, Topic: "local/ping", Payload: "ok", Direction: "published", TimestampMs: oldMs,
	}, []byte("ok")); err != nil {
		t.Fatal(err)
	}

	sysSvc := NewSystemWithDevTools(db, "0.2.1", nil, &DevToolsHooks{
		DataDir: dataDir,
		DBPath:  dbPath,
	})

	info := sysSvc.SupportInfo(ctx)
	if info.Version != "0.2.1" || info.GoVersion != runtime.Version() || info.SchemaVersion < 12 {
		t.Fatalf("unexpected enriched SupportInfo: %+v", info)
	}
	if info.ConnectionCount != 2 || info.SubscriptionCount != 1 || info.MessageCount != 3 || info.DBSizeBytes <= 0 {
		t.Fatalf("unexpected workspace/storage counts in SupportInfo: %+v", info)
	}

	// Sanitized export must redact secrets while keeping non-secret properties.
	sanitizedJSON, err := sysSvc.ExportWorkspaceWithOptions(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sanitizedJSON, "super-secret-pwd") ||
		strings.Contains(sanitizedJSON, "Bearer secret-jwt") ||
		strings.Contains(sanitizedJSON, "tok_999") {
		t.Fatal("sanitized workspace export still leaked secret values")
	}
	if !strings.Contains(sanitizedJSON, redactedSecretValue) || !strings.Contains(sanitizedJSON, "ap-east") {
		t.Fatalf("expected redacted marker and preserved non-secret fields in sanitized export: %s", sanitizedJSON)
	}

	// Raw export must still retain secrets for backup parity.
	rawJSON, err := sysSvc.ExportWorkspace(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rawJSON, "super-secret-pwd") {
		t.Fatal("expected unsanitized export to keep passwords")
	}

	// Prune messages older than 30 days on c1 only (leaves c1's recent message and c2's old message).
	pruneRes, err := sysSvc.PruneMessages(ctx, PruneMessagesRequest{
		ConnectionID:  c1.ID,
		OlderThanDays: 30,
		Vacuum:        true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if pruneRes.DeletedCount != 1 {
		t.Fatalf("expected DeletedCount=1, got %d", pruneRes.DeletedCount)
	}
	stats, err := sysSvc.GetStorageStats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if stats.MessageCount != 2 {
		t.Fatalf("expected 2 remaining messages, got %d", stats.MessageCount)
	}

	if _, err := sysSvc.VacuumDatabase(ctx); err != nil {
		t.Fatalf("VacuumDatabase failed: %v", err)
	}

	_ = mqttclient.DiagnosticEvent{}
}

func TestBackupAES256GCMEncryptionRoundTrip(t *testing.T) {
	ctx := t.Context()
	dataDir := t.TempDir()
	db, err := storage.Open(ctx, filepath.Join(dataDir, "enc.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	connSvc := NewConnections(db)
	created, err := connSvc.SaveConnection(ctx, Connection{
		Name:            "Encrypted Target",
		BrokerURL:       "mqtts://secret.broker.internal",
		Port:            8883,
		ProtocolVersion: "5.0",
		AuthType:        "basic",
		Username:        "admin",
		Password:        "topsecret-123",
	})
	if err != nil {
		t.Fatal(err)
	}

	backupSvc := NewBackup(db, dataDir, "0.2.1", nil)
	if _, err := backupSvc.SavePolicy(ctx, BackupPolicy{
		AutoEnabled:       true,
		IntervalMinutes:   1440,
		MaxCount:          10,
		MaxTotalSizeMB:    50,
		EncryptionEnabled: true,
	}); err == nil {
		t.Fatal("expected SavePolicy without encryption password to fail")
	}

	ov, err := backupSvc.SavePolicy(ctx, BackupPolicy{
		AutoEnabled:        true,
		IntervalMinutes:    1440,
		MaxCount:           10,
		MaxTotalSizeMB:     50,
		EncryptionEnabled:  true,
		EncryptionPassword: "correct-horse-battery",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !ov.Policy.EncryptionEnabled {
		t.Fatal("expected encryption policy to persist")
	}

	rec, err := backupSvc.CreateNow(ctx, `{"theme":"dark"}`)
	if err != nil {
		t.Fatal(err)
	}
	if !rec.Encrypted || !rec.HasClientData || rec.Connections != 1 {
		t.Fatalf("unexpected encrypted backup record metadata: %+v", rec)
	}

	diskBytes, err := os.ReadFile(rec.FilePath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(diskBytes), "topsecret-123") || strings.Contains(string(diskBytes), "secret.broker.internal") {
		t.Fatal("encrypted backup file leaked plaintext connection data")
	}

	// Clear stored policy password so restore tests explicit passphrase entry.
	if _, err := backupSvc.SavePolicy(ctx, BackupPolicy{
		AutoEnabled:       false,
		IntervalMinutes:   1440,
		MaxCount:          10,
		MaxTotalSizeMB:    50,
		EncryptionEnabled: false,
	}); err != nil {
		t.Fatal(err)
	}
	if err := connSvc.DeleteConnection(ctx, created.ID); err != nil {
		t.Fatal(err)
	}

	if _, err := backupSvc.RestoreWithPassword(ctx, rec.ID, "replace", "wrong-password"); err == nil || !strings.Contains(err.Error(), ErrBackupDecryptPrefix) {
		t.Fatalf("expected decrypt error on wrong password, got: %v", err)
	}

	res, err := backupSvc.RestoreWithPassword(ctx, rec.ID, "replace", "correct-horse-battery")
	if err != nil {
		t.Fatal(err)
	}
	if res.Connections != 1 {
		t.Fatalf("expected 1 restored connection, got %+v", res)
	}
	var clientMap map[string]string
	if err := json.Unmarshal([]byte(res.ClientDataJSON), &clientMap); err != nil || clientMap["theme"] != "dark" {
		t.Fatalf("expected restored client data, got %q (%v)", res.ClientDataJSON, err)
	}
}

func TestProxyConfigValidationAndPersistence(t *testing.T) {
	ctx := t.Context()
	dataDir := t.TempDir()
	sysSvc := NewSystemWithDevTools(nil, "0.2.1", nil, &DevToolsHooks{DataDir: dataDir})

	defCfg, err := sysSvc.GetProxyConfig(ctx)
	if err != nil || defCfg.Mode != proxyModeSystem {
		t.Fatalf("expected default system proxy mode, got %+v (%v)", defCfg, err)
	}

	if _, err := sysSvc.SaveProxyConfig(ctx, ProxyConfig{
		Mode:     "custom",
		ProxyURL: "ftp://127.0.0.1:21",
	}); err == nil {
		t.Fatal("expected unsupported ftp proxy scheme to fail")
	}

	saved, err := sysSvc.SaveProxyConfig(ctx, ProxyConfig{
		Mode:     "custom",
		ProxyURL: "http://127.0.0.1:7890",
		NoProxy:  "localhost, .internal",
	})
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := sysSvc.GetProxyConfig(ctx)
	if err != nil || loaded != saved {
		t.Fatalf("expected persisted proxy config %+v, got %+v (%v)", saved, loaded, err)
	}

	client, err := BuildProxyHTTPClient(saved, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	tr := client.Transport.(*http.Transport)
	bypassURL, _ := url.Parse("https://broker.internal/test")
	if pURL, _ := tr.Proxy(&http.Request{URL: bypassURL}); pURL != nil {
		t.Fatalf("expected .internal host to bypass proxy, got %v", pURL)
	}
	proxiedURL, _ := url.Parse("https://api.github.com/releases")
	if pURL, _ := tr.Proxy(&http.Request{URL: proxiedURL}); pURL == nil || pURL.Host != "127.0.0.1:7890" {
		t.Fatalf("expected api.github.com to use http proxy 127.0.0.1:7890, got %v", pURL)
	}
}
