package workspace

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"html"
	"io"
	"net/http"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

type mockCloudEntry struct {
	data    []byte
	modTime time.Time
	etag    string
}

// mockWebDAVTransport simulates a WebDAV server in memory with zero sockets.
type mockWebDAVTransport struct {
	mu           sync.Mutex
	username     string
	password     string
	rootPrefix   string // e.g. "/dav/mqtt-pilot-backups"
	dirCreated   bool
	requireAuth  bool
	files        map[string]mockCloudEntry
	mkcolCalls   int
	propfindHits int
}

func newMockWebDAVTransport(rootPrefix, username, password string, dirCreated bool) *mockWebDAVTransport {
	return &mockWebDAVTransport{
		username:    username,
		password:    password,
		rootPrefix:  strings.TrimRight(rootPrefix, "/"),
		dirCreated:  dirCreated,
		requireAuth: username != "" || password != "",
		files:       make(map[string]mockCloudEntry),
	}
}

func (m *mockWebDAVTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.requireAuth {
		expected := "Basic " + base64.StdEncoding.EncodeToString([]byte(m.username+":"+m.password))
		if req.Header.Get("Authorization") != expected {
			return makeHTTPResp(http.StatusUnauthorized, "Unauthorized", nil), nil
		}
	}

	reqPath := strings.TrimRight(req.URL.Path, "/")
	switch req.Method {
	case "MKCOL":
		m.mkcolCalls++
		if reqPath == m.rootPrefix || strings.HasPrefix(m.rootPrefix+"/", reqPath+"/") {
			if reqPath == m.rootPrefix {
				if m.dirCreated {
					return makeHTTPResp(http.StatusMethodNotAllowed, "", nil), nil
				}
				m.dirCreated = true
			}
			return makeHTTPResp(http.StatusCreated, "", nil), nil
		}
		return makeHTTPResp(http.StatusConflict, "", nil), nil

	case "PROPFIND":
		m.propfindHits++
		if !m.dirCreated {
			return makeHTTPResp(http.StatusNotFound, "Not Found", nil), nil
		}
		var buf strings.Builder
		buf.WriteString(`<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">`)
		// Collection entry (self) must be ignored by client parser.
		buf.WriteString(fmt.Sprintf(
			`<d:response><d:href>%s/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
			html.EscapeString(m.rootPrefix),
		))
		// Non-json noise file should be skipped too.
		buf.WriteString(fmt.Sprintf(
			`<d:response><d:href>%s/README.txt</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>12</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
			html.EscapeString(m.rootPrefix),
		))
		keys := make([]string, 0, len(m.files))
		for k := range m.files {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, name := range keys {
			entry := m.files[name]
			buf.WriteString(fmt.Sprintf(
				`<d:response><d:href>%s/%s</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>%d</d:getcontentlength><d:getlastmodified>%s</d:getlastmodified><d:getetag>"%s"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`,
				html.EscapeString(m.rootPrefix),
				html.EscapeString(name),
				len(entry.data),
				entry.modTime.UTC().Format(time.RFC1123),
				html.EscapeString(entry.etag),
			))
		}
		buf.WriteString(`</d:multistatus>`)
		return makeHTTPResp(207, buf.String(), map[string]string{"Content-Type": "application/xml"}), nil

	case http.MethodPut:
		if !m.dirCreated {
			return makeHTTPResp(http.StatusConflict, "", nil), nil
		}
		name := path.Base(req.URL.Path)
		body, _ := io.ReadAll(req.Body)
		m.files[name] = mockCloudEntry{
			data:    append([]byte(nil), body...),
			modTime: time.Now().UTC(),
			etag:    fmt.Sprintf("etag-%d", len(m.files)+1),
		}
		return makeHTTPResp(http.StatusCreated, "", nil), nil

	case http.MethodGet:
		name := path.Base(req.URL.Path)
		entry, ok := m.files[name]
		if !ok {
			return makeHTTPResp(http.StatusNotFound, "Not Found", nil), nil
		}
		return makeHTTPRespBytes(http.StatusOK, entry.data, map[string]string{"Content-Type": "application/json"}), nil

	case http.MethodDelete:
		name := path.Base(req.URL.Path)
		if _, ok := m.files[name]; !ok {
			return makeHTTPResp(http.StatusNotFound, "Not Found", nil), nil
		}
		delete(m.files, name)
		return makeHTTPResp(http.StatusNoContent, "", nil), nil
	}

	return makeHTTPResp(http.StatusMethodNotAllowed, "", nil), nil
}

// mockS3Transport simulates an S3 bucket supporting SigV4 verification and paginated ListObjectsV2.
type mockS3Transport struct {
	mu           sync.Mutex
	expectedKey  string
	bucket       string
	virtualHost  bool
	objects      map[string]mockCloudEntry
	lastAuth     string
	lastHost     string
	maxKeysLimit int
}

func newMockS3Transport(bucket, accessKey string, virtualHost bool) *mockS3Transport {
	return &mockS3Transport{
		expectedKey: accessKey,
		bucket:      bucket,
		virtualHost: virtualHost,
		objects:     make(map[string]mockCloudEntry),
	}
}

func (m *mockS3Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	auth := req.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 ") ||
		!strings.Contains(auth, "Credential="+m.expectedKey+"/") ||
		!strings.Contains(auth, "SignedHeaders=") ||
		!strings.Contains(auth, "Signature=") {
		return makeHTTPResp(http.StatusForbidden, `<Error><Code>InvalidAccessKeyId</Code><Message>bad sigv4</Message></Error>`, nil), nil
	}
	if req.Header.Get("X-Amz-Date") == "" || req.Header.Get("X-Amz-Content-Sha256") == "" {
		return makeHTTPResp(http.StatusBadRequest, `<Error><Code>MissingHeaders</Code></Error>`, nil), nil
	}
	m.lastAuth = auth
	m.lastHost = req.URL.Host

	var objectKey string
	if m.virtualHost {
		if !strings.HasPrefix(req.URL.Host, m.bucket+".") {
			return makeHTTPResp(http.StatusBadRequest, `<Error><Code>InvalidHost</Code></Error>`, nil), nil
		}
		objectKey = strings.TrimLeft(req.URL.Path, "/")
	} else {
		trimmed := strings.TrimLeft(req.URL.Path, "/")
		if trimmed != m.bucket && !strings.HasPrefix(trimmed, m.bucket+"/") {
			return makeHTTPResp(http.StatusNotFound, `<Error><Code>NoSuchBucket</Code><Message>bucket missing</Message></Error>`, nil), nil
		}
		objectKey = strings.TrimLeft(strings.TrimPrefix(trimmed, m.bucket), "/")
	}

	if req.Method == http.MethodGet && objectKey == "" && req.URL.Query().Get("list-type") == "2" {
		prefix := req.URL.Query().Get("prefix")
		token := req.URL.Query().Get("continuation-token")
		var matched []string
		for k := range m.objects {
			if prefix == "" || strings.HasPrefix(k, prefix) {
				matched = append(matched, k)
			}
		}
		sort.Strings(matched)

		start := 0
		if token == "page2" && len(matched) > 1 {
			start = 1
		}
		end := len(matched)
		truncated := false
		nextToken := ""
		if m.maxKeysLimit > 0 && end-start > m.maxKeysLimit {
			end = start + m.maxKeysLimit
			truncated = true
			nextToken = "page2"
		}

		var buf strings.Builder
		buf.WriteString(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">`)
		buf.WriteString(fmt.Sprintf(`<IsTruncated>%t</IsTruncated>`, truncated))
		if nextToken != "" {
			buf.WriteString(`<NextContinuationToken>` + nextToken + `</NextContinuationToken>`)
		}
		for _, k := range matched[start:end] {
			entry := m.objects[k]
			buf.WriteString(fmt.Sprintf(
				`<Contents><Key>%s</Key><LastModified>%s</LastModified><ETag>"%s"</ETag><Size>%d</Size></Contents>`,
				html.EscapeString(k),
				entry.modTime.UTC().Format(time.RFC3339),
				html.EscapeString(entry.etag),
				len(entry.data),
			))
		}
		buf.WriteString(`</ListBucketResult>`)
		return makeHTTPResp(http.StatusOK, buf.String(), map[string]string{"Content-Type": "application/xml"}), nil
	}

	switch req.Method {
	case http.MethodPut:
		body, _ := io.ReadAll(req.Body)
		sum := sha256.Sum256(body)
		if req.Header.Get("X-Amz-Content-Sha256") != hex.EncodeToString(sum[:]) {
			return makeHTTPResp(http.StatusBadRequest, `<Error><Code>XAmzContentSHA256Mismatch</Code></Error>`, nil), nil
		}
		m.objects[objectKey] = mockCloudEntry{
			data:    append([]byte(nil), body...),
			modTime: time.Now().UTC(),
			etag:    hex.EncodeToString(sum[:8]),
		}
		return makeHTTPResp(http.StatusOK, "", nil), nil

	case http.MethodGet:
		entry, ok := m.objects[objectKey]
		if !ok {
			return makeHTTPResp(http.StatusNotFound, `<Error><Code>NoSuchKey</Code><Message>not found</Message></Error>`, nil), nil
		}
		return makeHTTPRespBytes(http.StatusOK, entry.data, map[string]string{"Content-Type": "application/json"}), nil

	case http.MethodDelete:
		delete(m.objects, objectKey)
		return makeHTTPResp(http.StatusNoContent, "", nil), nil
	}

	return makeHTTPResp(http.StatusBadRequest, `<Error><Code>Unsupported</Code></Error>`, nil), nil
}

func makeHTTPResp(status int, body string, headers map[string]string) *http.Response {
	return makeHTTPRespBytes(status, []byte(body), headers)
}

func makeHTTPRespBytes(status int, body []byte, headers map[string]string) *http.Response {
	h := make(http.Header)
	for k, v := range headers {
		h.Set(k, v)
	}
	return &http.Response{
		StatusCode:    status,
		Status:        fmt.Sprintf("%d %s", status, http.StatusText(status)),
		Header:        h,
		Body:          io.NopCloser(bytes.NewReader(body)),
		ContentLength: int64(len(body)),
	}
}

func seedCloudTestConn(t *testing.T, conns *Connections, name, host string) Connection {
	t.Helper()
	conn, err := conns.SaveConnection(context.Background(), Connection{
		Name:            name,
		BrokerURL:       "mqtt://" + host,
		Port:            1883,
		ClientID:        "client-" + name,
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
	return conn
}

func TestCloudSyncConfigPersistenceAndValidation(t *testing.T) {
	ctx := context.Background()
	backup, _, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	cloud := NewCloudSync(backup, backup.dataDir, nil)
	defer cloud.Close()

	def, err := cloud.GetConfig(ctx)
	if err != nil {
		t.Fatalf("GetConfig: %v", err)
	}
	if def.Enabled || def.Provider != "webdav" || def.RemoteMaxCount != defaultRemoteMaxCount || !def.S3PathStyle {
		t.Fatalf("unexpected defaults: %+v", def)
	}

	// Enabled WebDAV without endpoint should fail validation.
	if _, err := cloud.SaveConfig(ctx, CloudSyncConfig{
		Enabled:  true,
		Provider: "webdav",
	}); err == nil {
		t.Fatal("expected validation error for empty WebDAV endpoint")
	}

	// Disabled S3 saves settings cleanly while normalizing prefix/region/limits.
	saved, err := cloud.SaveConfig(ctx, CloudSyncConfig{
		Enabled:        false,
		AutoUpload:     true,
		Provider:       "s3",
		RemoteMaxCount: 999,
		S3Endpoint:     "https://s3.example.com",
		S3Region:       "",
		S3Bucket:       "pilot-backups",
		S3Prefix:       "/nested/prefix/",
		S3AccessKey:    "AKIA123",
		S3SecretKey:    "SECRET456",
		S3PathStyle:    false,
	})
	if err != nil {
		t.Fatalf("SaveConfig: %v", err)
	}
	if saved.RemoteMaxCount != maxRemoteMaxCount || saved.S3Region != "us-east-1" || saved.S3Prefix != "nested/prefix" || saved.S3PathStyle {
		t.Fatalf("unexpected normalized S3 config: %+v", saved)
	}

	reloaded, err := cloud.GetConfig(ctx)
	if err != nil {
		t.Fatalf("reload GetConfig: %v", err)
	}
	if reloaded.S3Bucket != "pilot-backups" || reloaded.S3SecretKey != "SECRET456" || reloaded.S3PathStyle {
		t.Fatalf("unexpected reloaded config: %+v", reloaded)
	}
	if _, err := filepath.Abs(cloud.configPath()); err != nil {
		t.Fatalf("configPath err: %v", err)
	}
}

func TestCloudSyncWebDAVLifecycleAndRestore(t *testing.T) {
	ctx := context.Background()
	backup, conns, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	seedCloudTestConn(t, conns, "CloudBroker", "cloud-broker.local")

	var events []CloudSyncEvent
	var evMu sync.Mutex
	cloud := NewCloudSync(backup, backup.dataDir, func(ev CloudSyncEvent) {
		evMu.Lock()
		events = append(events, ev)
		evMu.Unlock()
	})
	defer cloud.Close()

	mockDAV := newMockWebDAVTransport("/dav/mqtt-pilot-backups", "alice", "s3cret", false)
	cloud.setHTTPClient(&http.Client{Transport: mockDAV})

	cfg := CloudSyncConfig{
		Enabled:        true,
		AutoUpload:     false,
		Provider:       "webdav",
		RemoteMaxCount: 2,
		WebDAVEndpoint: "https://dav.example.com/dav",
		WebDAVUsername: "alice",
		WebDAVPassword: "s3cret",
		WebDAVPath:     "/mqtt-pilot-backups",
	}
	if _, err := cloud.SaveConfig(ctx, cfg); err != nil {
		t.Fatalf("SaveConfig WebDAV: %v", err)
	}

	// TestConnection should auto-create missing remote directory via MKCOL.
	testRes, err := cloud.TestConnection(ctx, cfg)
	if err != nil {
		t.Fatalf("TestConnection: %v", err)
	}
	if !testRes.OK || mockDAV.mkcolCalls == 0 {
		t.Fatalf("expected MKCOL creation on TestConnection, got %+v (mkcol=%d)", testRes, mockDAV.mkcolCalls)
	}

	// Wrong password must fail cleanly.
	badCfg := cfg
	badCfg.WebDAVPassword = "wrong"
	if res, err := cloud.TestConnection(ctx, badCfg); err == nil || res.OK {
		t.Fatalf("expected 401 failure with bad password, got %+v", res)
	}

	// Upload 3 snapshots; RemoteMaxCount=2 should prune the oldest on remote.
	for i := 0; i < 3; i++ {
		time.Sleep(5 * time.Millisecond)
		if _, err := cloud.UploadNow(ctx, fmt.Sprintf(`{"settings":{"theme":"dark","n":%d}}`, i)); err != nil {
			t.Fatalf("UploadNow #%d: %v", i, err)
		}
	}

	remoteItems, err := cloud.ListRemote(ctx)
	if err != nil {
		t.Fatalf("ListRemote: %v", err)
	}
	if len(remoteItems) != 2 {
		t.Fatalf("expected remote retention pruning to keep 2 items, got %d", len(remoteItems))
	}
	for _, item := range remoteItems {
		if !item.SyncedLocal {
			t.Fatalf("expected %s to be marked SyncedLocal=true", item.FileName)
		}
	}

	// Delete local copy of newest snapshot and clear DB, then restore directly from cloud.
	newestRemote := remoteItems[0]
	if _, err := backup.Delete(ctx, newestRemote.BackupID); err != nil {
		t.Fatalf("delete local backup: %v", err)
	}
	if _, err := backup.db.ExecContext(ctx, `DELETE FROM connections`); err != nil {
		t.Fatalf("clear connections: %v", err)
	}

	remoteAfterDeleteLocal, err := cloud.ListRemote(ctx)
	if err != nil {
		t.Fatalf("ListRemote after local delete: %v", err)
	}
	if remoteAfterDeleteLocal[0].SyncedLocal {
		t.Fatalf("expected %s SyncedLocal=false after local delete", remoteAfterDeleteLocal[0].FileName)
	}

	res, err := cloud.RestoreRemote(ctx, newestRemote.Key, "replace")
	if err != nil {
		t.Fatalf("RestoreRemote: %v", err)
	}
	if res.Connections == 0 || !strings.Contains(res.ClientDataJSON, `"theme"`) || !strings.Contains(res.ClientDataJSON, `"dark"`) {
		t.Fatalf("unexpected RestoreRemote result: %+v", res)
	}

	var count int
	if err := backup.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM connections WHERE broker_url = ?`, "mqtt://cloud-broker.local").Scan(&count); err != nil || count != 1 {
		t.Fatalf("expected restored connection in DB, count=%d err=%v", count, err)
	}

	// DeleteRemote removes the item from remote store.
	if err := cloud.DeleteRemote(ctx, remoteItems[1].Key); err != nil {
		t.Fatalf("DeleteRemote: %v", err)
	}
	remaining, err := cloud.ListRemote(ctx)
	if err != nil {
		t.Fatalf("ListRemote final: %v", err)
	}
	if len(remaining) != 1 {
		t.Fatalf("expected 1 remaining remote item, got %d", len(remaining))
	}

	evMu.Lock()
	defer evMu.Unlock()
	if len(events) == 0 {
		t.Fatal("expected CloudSyncEvent callbacks to be emitted")
	}
}

func TestCloudSyncS3SigV4PaginationAndAutoUpload(t *testing.T) {
	ctx := context.Background()
	backup, conns, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	seedCloudTestConn(t, conns, "S3Broker", "s3-broker.local")

	cloud := NewCloudSync(backup, backup.dataDir, nil)
	defer cloud.Close()

	mockS3 := newMockS3Transport("mqtt-backups", "AKIAEXAMPLE", false)
	mockS3.maxKeysLimit = 1 // force ListObjectsV2 pagination
	cloud.setHTTPClient(&http.Client{Transport: mockS3})

	cfg := CloudSyncConfig{
		Enabled:        true,
		AutoUpload:     true,
		Provider:       "s3",
		RemoteMaxCount: 0, // unlimited
		S3Endpoint:     "http://127.0.0.1:9000",
		S3Region:       "us-east-1",
		S3Bucket:       "mqtt-backups",
		S3Prefix:       "team-a",
		S3AccessKey:    "AKIAEXAMPLE",
		S3SecretKey:    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		S3PathStyle:    true,
	}
	if _, err := cloud.SaveConfig(ctx, cfg); err != nil {
		t.Fatalf("SaveConfig S3: %v", err)
	}

	// Creating two manual local backups should automatically upload both via OnBackupCreated.
	rec1, err := backup.CreateNow(ctx, `{"v":1}`)
	if err != nil {
		t.Fatalf("CreateNow #1: %v", err)
	}
	time.Sleep(5 * time.Millisecond)
	rec2, err := backup.CreateNow(ctx, `{"v":2}`)
	if err != nil {
		t.Fatalf("CreateNow #2: %v", err)
	}

	cloud.bgWG.Wait()

	items, err := cloud.ListRemote(ctx)
	if err != nil {
		t.Fatalf("ListRemote S3 paginated: %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 paginated S3 items, got %d (%+v)", len(items), items)
	}
	if items[0].Key != "team-a/"+rec2.FileName && items[1].Key != "team-a/"+rec2.FileName {
		t.Fatalf("expected prefix key team-a/%s in %+v", rec2.FileName, items)
	}
	if !strings.HasPrefix(mockS3.lastAuth, "AWS4-HMAC-SHA256 ") {
		t.Fatalf("expected SigV4 header, got %q", mockS3.lastAuth)
	}

	// DownloadToLocal after deleting local copy of rec1.
	if _, err := backup.Delete(ctx, rec1.ID); err != nil {
		t.Fatalf("delete local rec1: %v", err)
	}
	imported, err := cloud.DownloadToLocal(ctx, "team-a/"+rec1.FileName)
	if err != nil {
		t.Fatalf("DownloadToLocal: %v", err)
	}
	if imported.ID != rec1.ID {
		t.Fatalf("expected downloaded ID %s, got %s", rec1.ID, imported.ID)
	}

	// Test Virtual-Host style URL generation too.
	vhostTransport := newMockS3Transport("vh-bucket", "AKIAVH", true)
	cloud.setHTTPClient(&http.Client{Transport: vhostTransport})
	vhCfg := cfg
	vhCfg.AutoUpload = false
	vhCfg.S3Endpoint = "https://s3.ap-southeast-1.amazonaws.com"
	vhCfg.S3Bucket = "vh-bucket"
	vhCfg.S3AccessKey = "AKIAVH"
	vhCfg.S3PathStyle = false
	if _, err := cloud.SaveConfig(ctx, vhCfg); err != nil {
		t.Fatalf("SaveConfig vhost: %v", err)
	}
	if _, err := cloud.UploadBackup(ctx, rec2.ID); err != nil {
		t.Fatalf("UploadBackup vhost: %v", err)
	}
	if vhostTransport.lastHost != "vh-bucket.s3.ap-southeast-1.amazonaws.com" {
		t.Fatalf("unexpected vhost URL host: %q", vhostTransport.lastHost)
	}
}

func TestBackupImportExternalSnapshotValidation(t *testing.T) {
	ctx := context.Background()
	backup, _, _, _, cleanup := setupBackupTestEnv(t)
	defer cleanup()

	if _, err := backup.importExternalSnapshot(ctx, "../escape.json", []byte(`{"schemaVersion":2,"backupId":"x"}`)); err == nil {
		t.Fatal("expected path traversal rejection")
	}
	if _, err := backup.importExternalSnapshot(ctx, "bad.json", []byte(`not-json`)); err == nil {
		t.Fatal("expected invalid JSON rejection")
	}
	if _, err := backup.importExternalSnapshot(ctx, "empty.json", []byte(`{}`)); err == nil {
		t.Fatal("expected unsupported JSON rejection")
	}
}
