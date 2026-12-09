package workspace

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo/netproxy"
)

const (
	cloudProviderWebDAV     = "webdav"
	cloudProviderS3         = "s3"
	defaultWebDAVPath       = "/mqtt-pilot-backups"
	defaultS3Region         = "us-east-1"
	defaultS3Prefix         = "mqtt-pilot-backups"
	defaultRemoteMaxCount   = 30
	maxRemoteMaxCount       = 500
	maxCloudSnapshotBytes   = 256 << 20 // 256 MiB safety cap
	cloudConfigFileName     = "cloud-sync.json"
	emptyPayloadSHA256Hex   = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
	webdavPropfindBody      = `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getetag/></D:prop></D:propfind>`
)

// CloudSyncConfig configures WebDAV or S3-compatible remote backup synchronization.
type CloudSyncConfig struct {
	Enabled        bool   `json:"enabled"`
	AutoUpload     bool   `json:"autoUpload"`
	Provider       string `json:"provider"` // "webdav" | "s3"
	RemoteMaxCount int    `json:"remoteMaxCount"`

	WebDAVEndpoint string `json:"webdavEndpoint"`
	WebDAVUsername string `json:"webdavUsername"`
	WebDAVPassword string `json:"webdavPassword"`
	WebDAVPath     string `json:"webdavPath"`

	S3Endpoint  string `json:"s3Endpoint"`
	S3Region    string `json:"s3Region"`
	S3Bucket    string `json:"s3Bucket"`
	S3Prefix    string `json:"s3Prefix"`
	S3AccessKey string `json:"s3AccessKey"`
	S3SecretKey string `json:"s3SecretKey"`
	S3PathStyle bool   `json:"s3PathStyle"`
}

// CloudBackupItem represents a backup snapshot stored on a remote WebDAV or S3 target.
type CloudBackupItem struct {
	Key            string `json:"key"`
	FileName       string `json:"fileName"`
	BackupID       string `json:"backupId"`
	SizeBytes      int64  `json:"sizeBytes"`
	LastModifiedMs int64  `json:"lastModifiedMs"`
	ETag           string `json:"etag,omitempty"`
	SyncedLocal    bool   `json:"syncedLocal"`
}

// CloudTestResult summarizes a connectivity and listing verification against the configured cloud provider.
type CloudTestResult struct {
	OK          bool   `json:"ok"`
	Provider    string `json:"provider"`
	Message     string `json:"message"`
	RemoteCount int    `json:"remoteCount"`
}

// CloudSyncEvent notifies the frontend of background or interactive cloud sync activity.
type CloudSyncEvent struct {
	Status    string `json:"status"` // "syncing" | "success" | "error"
	Action    string `json:"action"` // "upload" | "download" | "restore" | "delete" | "test" | "list"
	FileName  string `json:"fileName,omitempty"`
	Message   string `json:"message,omitempty"`
	Timestamp int64  `json:"timestamp"`
}

type cloudProvider interface {
	Test(ctx context.Context) (int, error)
	List(ctx context.Context) ([]CloudBackupItem, error)
	Upload(ctx context.Context, fileName string, data []byte) error
	Download(ctx context.Context, keyOrFileName string) (fileName string, raw []byte, err error)
	Delete(ctx context.Context, keyOrFileName string) error
}

// CloudSync manages remote backup synchronization over WebDAV or S3-compatible object storage.
type CloudSync struct {
	backup   *Backup
	dataDir  string
	onEvent  func(CloudSyncEvent)
	clientMu sync.RWMutex
	client   *http.Client

	mu       sync.Mutex
	opMu     sync.Mutex
	stopOnce sync.Once
	stopCh   chan struct{}
	bgWG     sync.WaitGroup
}

// DefaultCloudSyncConfig returns safe initial defaults with WebDAV selected and sync disabled.
func DefaultCloudSyncConfig() CloudSyncConfig {
	return CloudSyncConfig{
		Enabled:        false,
		AutoUpload:     false,
		Provider:       cloudProviderWebDAV,
		RemoteMaxCount: defaultRemoteMaxCount,
		WebDAVPath:     defaultWebDAVPath,
		S3Region:       defaultS3Region,
		S3Prefix:       defaultS3Prefix,
		S3PathStyle:    true,
	}
}

func normalizeCloudSyncConfig(cfg CloudSyncConfig) CloudSyncConfig {
	if cfg.Provider != cloudProviderS3 {
		cfg.Provider = cloudProviderWebDAV
	}
	if cfg.RemoteMaxCount < 0 {
		cfg.RemoteMaxCount = 0
	} else if cfg.RemoteMaxCount > maxRemoteMaxCount {
		cfg.RemoteMaxCount = maxRemoteMaxCount
	}

	cfg.WebDAVEndpoint = strings.TrimSpace(cfg.WebDAVEndpoint)
	cfg.WebDAVUsername = strings.TrimSpace(cfg.WebDAVUsername)
	cfg.WebDAVPath = normalizeWebDAVPath(cfg.WebDAVPath)

	cfg.S3Endpoint = strings.TrimSpace(cfg.S3Endpoint)
	cfg.S3Region = strings.TrimSpace(cfg.S3Region)
	if cfg.S3Region == "" {
		cfg.S3Region = defaultS3Region
	}
	cfg.S3Bucket = strings.TrimSpace(cfg.S3Bucket)
	cfg.S3Prefix = strings.Trim(strings.TrimSpace(cfg.S3Prefix), "/")
	cfg.S3AccessKey = strings.TrimSpace(cfg.S3AccessKey)
	return cfg
}

func normalizeWebDAVPath(p string) string {
	trimmed := strings.TrimSpace(p)
	if trimmed == "" || trimmed == "/" {
		return ""
	}
	cleaned := path.Clean("/" + trimmed)
	if cleaned == "/" || cleaned == "." {
		return ""
	}
	return cleaned
}

// NewCloudSync creates a CloudSync service backed by `<dataDir>/cloud-sync.json` and the local Backup service.
func NewCloudSync(backup *Backup, dataDir string, onEvent func(CloudSyncEvent)) *CloudSync {
	cs := &CloudSync{
		backup:  backup,
		dataDir: strings.TrimSpace(dataDir),
		onEvent: onEvent,
		client: &http.Client{
			Transport: netproxy.Transport().Clone(),
			Timeout:   60 * time.Second,
		},
		stopCh: make(chan struct{}),
	}
	if backup != nil {
		backup.setOnBackupCreated(cs.notifyLocalBackupCreated)
	}
	return cs
}

// setHTTPClient overrides the HTTP client (primarily used in unit tests with mock transports).
func (c *CloudSync) setHTTPClient(client *http.Client) {
	if client == nil {
		return
	}
	c.clientMu.Lock()
	c.client = client
	c.clientMu.Unlock()
}

func (c *CloudSync) httpClient() *http.Client {
	c.clientMu.RLock()
	client := c.client
	c.clientMu.RUnlock()
	return client
}

func (c *CloudSync) emitEvent(status, action, fileName, message string) {
	if c.onEvent == nil {
		return
	}
	c.onEvent(CloudSyncEvent{
		Status:    status,
		Action:    action,
		FileName:  fileName,
		Message:   message,
		Timestamp: time.Now().UnixMilli(),
	})
}

func (c *CloudSync) configPath() string {
	if c.dataDir == "" {
		return ""
	}
	return filepath.Join(c.dataDir, cloudConfigFileName)
}

func (c *CloudSync) loadConfigLocked() CloudSyncConfig {
	p := c.configPath()
	if p == "" {
		return DefaultCloudSyncConfig()
	}
	raw, err := os.ReadFile(p)
	if err != nil {
		return DefaultCloudSyncConfig()
	}
	cfg := DefaultCloudSyncConfig()
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return DefaultCloudSyncConfig()
	}
	return normalizeCloudSyncConfig(cfg)
}

func (c *CloudSync) saveConfigLocked(cfg CloudSyncConfig) error {
	p := c.configPath()
	if p == "" {
		return errors.New("云同步配置目录未初始化")
	}
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return fmt.Errorf("创建配置目录失败: %w", err)
	}
	encoded, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("编码云同步配置失败: %w", err)
	}
	tmpPath := p + ".tmp"
	if err := os.WriteFile(tmpPath, encoded, 0o600); err != nil {
		return fmt.Errorf("写入云同步配置失败: %w", err)
	}
	if err := os.Rename(tmpPath, p); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("保存云同步配置失败: %w", err)
	}
	return nil
}

// GetConfig returns the stored cloud synchronization configuration (with safe defaults if unset).
func (c *CloudSync) GetConfig(_ context.Context) (CloudSyncConfig, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.loadConfigLocked(), nil
}

// SaveConfig validates, normalizes, and persists the cloud synchronization configuration (`0o600`).
func (c *CloudSync) SaveConfig(_ context.Context, cfg CloudSyncConfig) (CloudSyncConfig, error) {
	normalized := normalizeCloudSyncConfig(cfg)
	if normalized.Enabled {
		if _, err := c.buildProvider(normalized); err != nil {
			return CloudSyncConfig{}, err
		}
	}

	c.mu.Lock()
	err := c.saveConfigLocked(normalized)
	c.mu.Unlock()
	if err != nil {
		return CloudSyncConfig{}, err
	}
	return normalized, nil
}

func (c *CloudSync) buildProvider(cfg CloudSyncConfig) (cloudProvider, error) {
	client := c.httpClient()
	switch cfg.Provider {
	case cloudProviderS3:
		if err := validateHTTPURL(cfg.S3Endpoint, "S3 Endpoint"); err != nil {
			return nil, err
		}
		if cfg.S3Bucket == "" {
			return nil, errors.New("请填写 S3 Bucket 名称")
		}
		if cfg.S3AccessKey == "" || cfg.S3SecretKey == "" {
			return nil, errors.New("请填写 S3 Access Key 与 Secret Key")
		}
		return &s3Provider{cfg: cfg, client: client}, nil
	case cloudProviderWebDAV:
		if err := validateHTTPURL(cfg.WebDAVEndpoint, "WebDAV 地址"); err != nil {
			return nil, err
		}
		return &webdavProvider{cfg: cfg, client: client}, nil
	default:
		return nil, fmt.Errorf("不支持的云存储类型: %s", cfg.Provider)
	}
}

func validateHTTPURL(raw, fieldLabel string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return fmt.Errorf("请填写%s", fieldLabel)
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("%s 格式无效，请以 http:// 或 https:// 开头", fieldLabel)
	}
	return nil
}

func (c *CloudSync) currentProvider(requireEnabled bool) (CloudSyncConfig, cloudProvider, error) {
	c.mu.Lock()
	cfg := c.loadConfigLocked()
	c.mu.Unlock()
	if requireEnabled && !cfg.Enabled {
		return cfg, nil, errors.New("云同步尚未启用")
	}
	prov, err := c.buildProvider(cfg)
	if err != nil {
		return cfg, nil, err
	}
	return cfg, prov, nil
}

// TestConnection tests credentials and remote directory/bucket reachability for the provided config without saving it.
func (c *CloudSync) TestConnection(ctx context.Context, cfg CloudSyncConfig) (CloudTestResult, error) {
	normalized := normalizeCloudSyncConfig(cfg)
	prov, err := c.buildProvider(normalized)
	if err != nil {
		c.emitEvent("error", "test", "", err.Error())
		return CloudTestResult{
			OK:       false,
			Provider: normalized.Provider,
			Message:  err.Error(),
		}, err
	}

	c.emitEvent("syncing", "test", "", "")
	count, err := prov.Test(ctx)
	if err != nil {
		c.emitEvent("error", "test", "", err.Error())
		return CloudTestResult{
			OK:       false,
			Provider: normalized.Provider,
			Message:  err.Error(),
		}, err
	}

	msg := fmt.Sprintf("连接成功，远端共有 %d 份快照", count)
	c.emitEvent("success", "test", "", msg)
	return CloudTestResult{
		OK:          true,
		Provider:    normalized.Provider,
		Message:     msg,
		RemoteCount: count,
	}, nil
}

// ListRemote fetches all `.json` backup snapshots on the remote store and marks which ones exist locally.
func (c *CloudSync) ListRemote(ctx context.Context) ([]CloudBackupItem, error) {
	_, prov, err := c.currentProvider(true)
	if err != nil {
		return nil, err
	}
	items, err := prov.List(ctx)
	if err != nil {
		c.emitEvent("error", "list", "", err.Error())
		return nil, err
	}
	c.annotateSyncedLocal(ctx, items)
	return items, nil
}

func (c *CloudSync) annotateSyncedLocal(ctx context.Context, items []CloudBackupItem) {
	if c.backup == nil || len(items) == 0 {
		return
	}
	ov, err := c.backup.Overview(ctx)
	if err != nil {
		return
	}
	localIDs := make(map[string]struct{}, len(ov.Records))
	localFiles := make(map[string]struct{}, len(ov.Records))
	for _, rec := range ov.Records {
		localIDs[rec.ID] = struct{}{}
		localFiles[rec.FileName] = struct{}{}
	}
	for i := range items {
		if _, ok := localIDs[items[i].BackupID]; ok {
			items[i].SyncedLocal = true
			continue
		}
		if _, ok := localFiles[items[i].FileName]; ok {
			items[i].SyncedLocal = true
		}
	}
}

// UploadNow creates a manual local snapshot (incorporating client settings JSON) and uploads it immediately.
func (c *CloudSync) UploadNow(ctx context.Context, clientDataJSON string) (CloudBackupItem, error) {
	if c.backup == nil {
		return CloudBackupItem{}, errors.New("本地备份服务未初始化")
	}
	if _, _, err := c.currentProvider(true); err != nil {
		return CloudBackupItem{}, err
	}

	rec, err := c.backup.createManualSnapshot(ctx, clientDataJSON, false)
	if err != nil {
		return CloudBackupItem{}, err
	}
	return c.UploadBackup(ctx, rec.ID)
}

// UploadBackup uploads an existing local backup snapshot by ID (or file name) and applies remote retention pruning.
func (c *CloudSync) UploadBackup(ctx context.Context, backupID string) (CloudBackupItem, error) {
	if c.backup == nil {
		return CloudBackupItem{}, errors.New("本地备份服务未初始化")
	}
	cfg, prov, err := c.currentProvider(true)
	if err != nil {
		return CloudBackupItem{}, err
	}

	fileName, raw, err := c.backup.readBackupBytes(backupID)
	if err != nil {
		c.emitEvent("error", "upload", backupID, err.Error())
		return CloudBackupItem{}, err
	}

	c.emitEvent("syncing", "upload", fileName, "")
	c.opMu.Lock()
	err = prov.Upload(ctx, fileName, raw)
	if err == nil && cfg.RemoteMaxCount > 0 {
		c.pruneRemoteLocked(ctx, prov, cfg.RemoteMaxCount)
	}
	c.opMu.Unlock()

	if err != nil {
		c.emitEvent("error", "upload", fileName, err.Error())
		return CloudBackupItem{}, err
	}

	item := CloudBackupItem{
		Key:            fileName,
		FileName:       fileName,
		BackupID:       strings.TrimSuffix(fileName, ".json"),
		SizeBytes:      int64(len(raw)),
		LastModifiedMs: time.Now().UnixMilli(),
		SyncedLocal:    true,
	}
	c.emitEvent("success", "upload", fileName, "")
	return item, nil
}

func (c *CloudSync) pruneRemoteLocked(ctx context.Context, prov cloudProvider, maxCount int) {
	if maxCount <= 0 {
		return
	}
	items, err := prov.List(ctx)
	if err != nil || len(items) <= maxCount {
		return
	}
	for _, oldItem := range items[maxCount:] {
		_ = prov.Delete(ctx, oldItem.Key)
	}
}

// DownloadToLocal downloads a remote backup snapshot and saves it into the local `<dataDir>/backups/` directory.
func (c *CloudSync) DownloadToLocal(ctx context.Context, keyOrFileName string) (BackupRecord, error) {
	if c.backup == nil {
		return BackupRecord{}, errors.New("本地备份服务未初始化")
	}
	_, prov, err := c.currentProvider(true)
	if err != nil {
		return BackupRecord{}, err
	}

	displayName := path.Base(strings.TrimSpace(keyOrFileName))
	c.emitEvent("syncing", "download", displayName, "")
	fileName, raw, err := prov.Download(ctx, keyOrFileName)
	if err != nil {
		c.emitEvent("error", "download", displayName, err.Error())
		return BackupRecord{}, err
	}

	rec, err := c.backup.importExternalSnapshot(ctx, fileName, raw)
	if err != nil {
		c.emitEvent("error", "download", fileName, err.Error())
		return BackupRecord{}, err
	}

	c.emitEvent("success", "download", rec.FileName, "")
	return rec, nil
}

// RestoreRemote downloads a remote snapshot to local backup storage and restores it using `mode` ("replace" or "merge").
func (c *CloudSync) RestoreRemote(ctx context.Context, keyOrFileName string, mode string) (RestoreResult, error) {
	return c.RestoreRemoteWithPassword(ctx, keyOrFileName, mode, "")
}

// RestoreRemoteWithPassword downloads a remote snapshot and decrypts it using an optional password when encrypted.
func (c *CloudSync) RestoreRemoteWithPassword(
	ctx context.Context,
	keyOrFileName string,
	mode string,
	password string,
) (RestoreResult, error) {
	if c.backup == nil {
		return RestoreResult{}, errors.New("本地备份服务未初始化")
	}
	_, prov, err := c.currentProvider(true)
	if err != nil {
		return RestoreResult{}, err
	}

	displayName := path.Base(strings.TrimSpace(keyOrFileName))
	c.emitEvent("syncing", "restore", displayName, "")
	fileName, raw, err := prov.Download(ctx, keyOrFileName)
	if err != nil {
		c.emitEvent("error", "restore", displayName, err.Error())
		return RestoreResult{}, err
	}

	rec, err := c.backup.importExternalSnapshot(ctx, fileName, raw)
	if err != nil {
		c.emitEvent("error", "restore", fileName, err.Error())
		return RestoreResult{}, err
	}

	res, err := c.backup.RestoreWithPassword(ctx, rec.ID, mode, password)
	if err != nil {
		c.emitEvent("error", "restore", rec.FileName, err.Error())
		return RestoreResult{}, err
	}

	c.emitEvent("success", "restore", rec.FileName, "")
	return res, nil
}

// DeleteRemote deletes a remote backup snapshot by object key or file name.
func (c *CloudSync) DeleteRemote(ctx context.Context, keyOrFileName string) error {
	_, prov, err := c.currentProvider(true)
	if err != nil {
		return err
	}
	displayName := path.Base(strings.TrimSpace(keyOrFileName))
	c.emitEvent("syncing", "delete", displayName, "")
	if err := prov.Delete(ctx, keyOrFileName); err != nil {
		c.emitEvent("error", "delete", displayName, err.Error())
		return err
	}
	c.emitEvent("success", "delete", displayName, "")
	return nil
}

func (c *CloudSync) notifyLocalBackupCreated(rec BackupRecord) {
	if rec.ID == "" {
		return
	}
	c.mu.Lock()
	cfg := c.loadConfigLocked()
	c.mu.Unlock()
	if !cfg.Enabled || !cfg.AutoUpload {
		return
	}

	c.bgWG.Add(1)
	go func() {
		defer c.bgWG.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()

		doneCh := make(chan struct{})
		go func() {
			select {
			case <-c.stopCh:
				cancel()
			case <-doneCh:
			}
		}()

		_, _ = c.UploadBackup(ctx, rec.ID)
		close(doneCh)
	}()
}

// Close cancels and waits for any in-flight background cloud uploads.
func (c *CloudSync) Close() {
	c.stopOnce.Do(func() {
		close(c.stopCh)
	})
	c.bgWG.Wait()
}

// -------------------- WebDAV Provider --------------------

type webdavProvider struct {
	cfg    CloudSyncConfig
	client *http.Client
}

func (p *webdavProvider) folderURL() (*url.URL, []string, error) {
	base, err := url.Parse(strings.TrimRight(p.cfg.WebDAVEndpoint, "/"))
	if err != nil || base.Host == "" {
		return nil, nil, errors.New("WebDAV 地址无效")
	}
	basePath := strings.TrimRight(base.Path, "/")
	sub := normalizeWebDAVPath(p.cfg.WebDAVPath)
	var segments []string
	if sub != "" {
		for _, seg := range strings.Split(strings.Trim(sub, "/"), "/") {
			if seg != "" {
				segments = append(segments, seg)
			}
		}
	}
	fullURL := *base
	if len(segments) > 0 {
		fullURL.Path = basePath + "/" + strings.Join(segments, "/")
	} else {
		fullURL.Path = basePath
	}
	if fullURL.Path == "" {
		fullURL.Path = "/"
	}
	return &fullURL, segments, nil
}

func (p *webdavProvider) folderURLWithTrailingSlash() (string, error) {
	u, _, err := p.folderURL()
	if err != nil {
		return "", err
	}
	if !strings.HasSuffix(u.Path, "/") {
		u.Path += "/"
	}
	return u.String(), nil
}

func (p *webdavProvider) itemURL(keyOrFileName string) (string, string, error) {
	fileName := path.Base(strings.TrimSpace(keyOrFileName))
	if fileName == "" || fileName == "." || fileName == ".." || strings.ContainsAny(fileName, `/\`) {
		return "", "", errors.New("无效的远端文件名")
	}
	u, _, err := p.folderURL()
	if err != nil {
		return "", "", err
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/" + fileName
	return u.String(), fileName, nil
}

func (p *webdavProvider) applyAuth(req *http.Request) {
	if p.cfg.WebDAVUsername != "" || p.cfg.WebDAVPassword != "" {
		req.SetBasicAuth(p.cfg.WebDAVUsername, p.cfg.WebDAVPassword)
	}
}

func (p *webdavProvider) ensureDir(ctx context.Context) error {
	base, err := url.Parse(strings.TrimRight(p.cfg.WebDAVEndpoint, "/"))
	if err != nil {
		return err
	}
	_, segments, err := p.folderURL()
	if err != nil {
		return err
	}
	if len(segments) == 0 {
		return nil
	}
	curPath := strings.TrimRight(base.Path, "/")
	for _, seg := range segments {
		curPath = curPath + "/" + seg
		u := *base
		u.Path = curPath + "/"
		req, err := http.NewRequestWithContext(ctx, "MKCOL", u.String(), nil)
		if err != nil {
			return err
		}
		p.applyAuth(req)
		resp, err := p.client.Do(req)
		if err != nil {
			return fmt.Errorf("创建 WebDAV 目录失败: %w", err)
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()

		switch resp.StatusCode {
		case http.StatusOK, http.StatusCreated, http.StatusNoContent, http.StatusMovedPermanently, http.StatusMethodNotAllowed:
			// Already exists or created cleanly.
		case http.StatusUnauthorized, http.StatusForbidden:
			return fmt.Errorf("WebDAV 认证或权限失败 (HTTP %d)", resp.StatusCode)
		case http.StatusConflict:
			return fmt.Errorf("WebDAV 父目录不存在 (HTTP %d)", resp.StatusCode)
		default:
			if resp.StatusCode >= 400 {
				return fmt.Errorf("WebDAV 创建目录失败 (HTTP %d)", resp.StatusCode)
			}
		}
	}
	return nil
}

func (p *webdavProvider) Test(ctx context.Context) (int, error) {
	items, err := p.List(ctx)
	if err != nil {
		return 0, err
	}
	return len(items), nil
}

func (p *webdavProvider) List(ctx context.Context) ([]CloudBackupItem, error) {
	items, status, err := p.propfindOnce(ctx)
	if status == http.StatusNotFound {
		if mkErr := p.ensureDir(ctx); mkErr != nil {
			return nil, mkErr
		}
		items, status, err = p.propfindOnce(ctx)
	}
	if err != nil {
		return nil, err
	}
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		return nil, fmt.Errorf("WebDAV 认证失败 (HTTP %d)", status)
	}
	if status >= 400 {
		return nil, fmt.Errorf("WebDAV 列出远端快照失败 (HTTP %d)", status)
	}
	sortCloudBackupItems(items)
	return items, nil
}

func (p *webdavProvider) propfindOnce(ctx context.Context) ([]CloudBackupItem, int, error) {
	targetURL, err := p.folderURLWithTrailingSlash()
	if err != nil {
		return nil, 0, err
	}
	req, err := http.NewRequestWithContext(ctx, "PROPFIND", targetURL, strings.NewReader(webdavPropfindBody))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Depth", "1")
	req.Header.Set("Content-Type", "application/xml; charset=utf-8")
	p.applyAuth(req)

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("连接 WebDAV 服务器失败: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, resp.StatusCode, fmt.Errorf("读取 WebDAV 响应失败: %w", err)
	}
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode >= 400 {
		return nil, resp.StatusCode, nil
	}

	items, err := parseWebDAVMultiStatus(body)
	if err != nil {
		return nil, resp.StatusCode, fmt.Errorf("解析 WebDAV 目录清单失败: %w", err)
	}
	return items, resp.StatusCode, nil
}

func (p *webdavProvider) Upload(ctx context.Context, fileName string, data []byte) error {
	if err := p.ensureDir(ctx); err != nil {
		return err
	}
	targetURL, _, err := p.itemURL(fileName)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.ContentLength = int64(len(data))
	req.Header.Set("Content-Type", "application/json")
	p.applyAuth(req)

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("WebDAV 上传失败: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode >= 400 {
		return fmt.Errorf("WebDAV 上传失败 (HTTP %d)", resp.StatusCode)
	}
	return nil
}

func (p *webdavProvider) Download(ctx context.Context, keyOrFileName string) (string, []byte, error) {
	targetURL, fileName, err := p.itemURL(keyOrFileName)
	if err != nil {
		return "", nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return "", nil, err
	}
	p.applyAuth(req)

	resp, err := p.client.Do(req)
	if err != nil {
		return "", nil, fmt.Errorf("WebDAV 下载失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return "", nil, fmt.Errorf("WebDAV 下载失败 (HTTP %d)", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxCloudSnapshotBytes+1))
	if err != nil {
		return "", nil, fmt.Errorf("读取 WebDAV 文件内容失败: %w", err)
	}
	if len(raw) > maxCloudSnapshotBytes {
		return "", nil, errors.New("远端备份文件超过最大限制")
	}
	return fileName, raw, nil
}

func (p *webdavProvider) Delete(ctx context.Context, keyOrFileName string) error {
	targetURL, _, err := p.itemURL(keyOrFileName)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, targetURL, nil)
	if err != nil {
		return err
	}
	p.applyAuth(req)

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("WebDAV 删除失败: %w", err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode >= 400 && resp.StatusCode != http.StatusNotFound {
		return fmt.Errorf("WebDAV 删除失败 (HTTP %d)", resp.StatusCode)
	}
	return nil
}

type davMultiStatus struct {
	Responses []davResponse `xml:"response"`
}

type davResponse struct {
	Href      string        `xml:"href"`
	PropStats []davPropStat `xml:"propstat"`
}

type davPropStat struct {
	Prop   davProp `xml:"prop"`
	Status string  `xml:"status"`
}

type davProp struct {
	ResourceType *davResourceType `xml:"resourcetype"`
	ContentLen   string           `xml:"getcontentlength"`
	LastModified string           `xml:"getlastmodified"`
	ETag         string           `xml:"getetag"`
}

type davResourceType struct {
	Collection *struct{} `xml:"collection"`
}

func parseWebDAVMultiStatus(body []byte) ([]CloudBackupItem, error) {
	var ms davMultiStatus
	if err := xml.Unmarshal(body, &ms); err != nil {
		return nil, err
	}

	items := make([]CloudBackupItem, 0, len(ms.Responses))
	seen := make(map[string]struct{})
	for _, r := range ms.Responses {
		rawHref := strings.TrimSpace(r.Href)
		if rawHref == "" || strings.HasSuffix(rawHref, "/") {
			continue
		}
		hrefPath := rawHref
		if parsed, err := url.Parse(rawHref); err == nil && parsed.Path != "" {
			hrefPath = parsed.Path
		}
		if strings.HasSuffix(hrefPath, "/") {
			continue
		}
		base := path.Base(hrefPath)
		unescaped, err := url.PathUnescape(base)
		if err == nil && unescaped != "" {
			base = unescaped
		}
		if !strings.HasSuffix(strings.ToLower(base), ".json") {
			continue
		}

		isCollection := false
		var sizeBytes int64
		var modMs int64
		var etag string

		for _, ps := range r.PropStats {
			if ps.Status != "" && !strings.Contains(ps.Status, "200") {
				continue
			}
			if ps.Prop.ResourceType != nil && ps.Prop.ResourceType.Collection != nil {
				isCollection = true
				break
			}
			if ps.Prop.ContentLen != "" {
				if parsedSize, err := strconv.ParseInt(strings.TrimSpace(ps.Prop.ContentLen), 10, 64); err == nil {
					sizeBytes = parsedSize
				}
			}
			if ps.Prop.LastModified != "" {
				modMs = parseHTTPOrISO8601TimeMs(ps.Prop.LastModified)
			}
			if ps.Prop.ETag != "" {
				etag = strings.Trim(strings.TrimSpace(ps.Prop.ETag), `"`)
			}
		}
		if isCollection {
			continue
		}
		if _, dup := seen[base]; dup {
			continue
		}
		seen[base] = struct{}{}

		items = append(items, CloudBackupItem{
			Key:            base,
			FileName:       base,
			BackupID:       strings.TrimSuffix(base, ".json"),
			SizeBytes:      sizeBytes,
			LastModifiedMs: modMs,
			ETag:           etag,
		})
	}
	return items, nil
}

// -------------------- S3-Compatible Provider --------------------

type s3Provider struct {
	cfg    CloudSyncConfig
	client *http.Client
}

func (p *s3Provider) buildURL(objectKey string, query url.Values) (*url.URL, error) {
	base, err := url.Parse(strings.TrimRight(p.cfg.S3Endpoint, "/"))
	if err != nil || base.Host == "" {
		return nil, errors.New("S3 Endpoint 无效")
	}

	u := *base
	basePath := strings.TrimRight(base.Path, "/")
	cleanKey := strings.TrimLeft(objectKey, "/")

	if p.cfg.S3PathStyle {
		if cleanKey != "" {
			u.Path = basePath + "/" + p.cfg.S3Bucket + "/" + cleanKey
		} else {
			u.Path = basePath + "/" + p.cfg.S3Bucket
		}
	} else {
		u.Host = p.cfg.S3Bucket + "." + base.Host
		if cleanKey != "" {
			u.Path = basePath + "/" + cleanKey
		} else if basePath != "" {
			u.Path = basePath
		} else {
			u.Path = "/"
		}
	}

	if len(query) > 0 {
		u.RawQuery = query.Encode()
	}
	return &u, nil
}

func (p *s3Provider) objectKeyFor(keyOrFileName string) (objectKey string, fileName string, err error) {
	trimmed := strings.TrimLeft(strings.TrimSpace(keyOrFileName), "/")
	if trimmed == "" || strings.Contains(trimmed, "..") || strings.Contains(trimmed, `\`) {
		return "", "", errors.New("无效的 S3 对象路径")
	}
	prefix := strings.Trim(p.cfg.S3Prefix, "/")
	if !strings.Contains(trimmed, "/") && prefix != "" {
		objectKey = prefix + "/" + trimmed
	} else {
		objectKey = trimmed
	}
	fileName = path.Base(objectKey)
	if fileName == "" || fileName == "." || fileName == ".." {
		return "", "", errors.New("无效的 S3 对象文件名")
	}
	return objectKey, fileName, nil
}

func (p *s3Provider) Test(ctx context.Context) (int, error) {
	items, err := p.List(ctx)
	if err != nil {
		return 0, err
	}
	return len(items), nil
}

func (p *s3Provider) List(ctx context.Context) ([]CloudBackupItem, error) {
	prefix := strings.Trim(p.cfg.S3Prefix, "/")
	listPrefix := ""
	if prefix != "" {
		listPrefix = prefix + "/"
	}

	var allItems []CloudBackupItem
	continuationToken := ""

	for page := 0; page < 10; page++ {
		q := url.Values{}
		q.Set("list-type", "2")
		if listPrefix != "" {
			q.Set("prefix", listPrefix)
		}
		if continuationToken != "" {
			q.Set("continuation-token", continuationToken)
		}

		targetURL, err := p.buildURL("", q)
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL.String(), nil)
		if err != nil {
			return nil, err
		}
		signS3Request(req, p.cfg.S3Region, p.cfg.S3AccessKey, p.cfg.S3SecretKey, emptyPayloadSHA256Hex, time.Now())

		resp, err := p.client.Do(req)
		if err != nil {
			return nil, fmt.Errorf("连接 S3 存储失败: %w", err)
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			return nil, fmt.Errorf("读取 S3 响应失败: %w", readErr)
		}
		if resp.StatusCode >= 400 {
			return nil, formatS3Error("列出 S3 快照失败", resp.StatusCode, body)
		}

		var res s3ListBucketResult
		if err := xml.Unmarshal(body, &res); err != nil {
			return nil, fmt.Errorf("解析 S3 对象列表失败: %w", err)
		}

		for _, obj := range res.Contents {
			if strings.HasSuffix(obj.Key, "/") {
				continue
			}
			base := path.Base(obj.Key)
			if !strings.HasSuffix(strings.ToLower(base), ".json") {
				continue
			}
			allItems = append(allItems, CloudBackupItem{
				Key:            obj.Key,
				FileName:       base,
				BackupID:       strings.TrimSuffix(base, ".json"),
				SizeBytes:      obj.Size,
				LastModifiedMs: parseHTTPOrISO8601TimeMs(obj.LastModified),
				ETag:           strings.Trim(strings.TrimSpace(obj.ETag), `"`),
			})
		}

		if !res.IsTruncated || res.NextContinuationToken == "" {
			break
		}
		continuationToken = res.NextContinuationToken
	}

	sortCloudBackupItems(allItems)
	return allItems, nil
}

func (p *s3Provider) Upload(ctx context.Context, fileName string, data []byte) error {
	cleanBase := path.Base(strings.TrimSpace(fileName))
	objectKey, _, err := p.objectKeyFor(cleanBase)
	if err != nil {
		return err
	}
	targetURL, err := p.buildURL(objectKey, nil)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL.String(), bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.ContentLength = int64(len(data))
	req.Header.Set("Content-Type", "application/json")
	sum := sha256.Sum256(data)
	signS3Request(req, p.cfg.S3Region, p.cfg.S3AccessKey, p.cfg.S3SecretKey, hex.EncodeToString(sum[:]), time.Now())

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("S3 上传失败: %w", err)
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	_ = resp.Body.Close()

	if resp.StatusCode >= 400 {
		return formatS3Error("S3 上传失败", resp.StatusCode, body)
	}
	return nil
}

func (p *s3Provider) Download(ctx context.Context, keyOrFileName string) (string, []byte, error) {
	objectKey, fileName, err := p.objectKeyFor(keyOrFileName)
	if err != nil {
		return "", nil, err
	}
	targetURL, err := p.buildURL(objectKey, nil)
	if err != nil {
		return "", nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL.String(), nil)
	if err != nil {
		return "", nil, err
	}
	signS3Request(req, p.cfg.S3Region, p.cfg.S3AccessKey, p.cfg.S3SecretKey, emptyPayloadSHA256Hex, time.Now())

	resp, err := p.client.Do(req)
	if err != nil {
		return "", nil, fmt.Errorf("S3 下载失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		return "", nil, formatS3Error("S3 下载失败", resp.StatusCode, errBody)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxCloudSnapshotBytes+1))
	if err != nil {
		return "", nil, fmt.Errorf("读取 S3 文件内容失败: %w", err)
	}
	if len(raw) > maxCloudSnapshotBytes {
		return "", nil, errors.New("远端备份文件超过最大限制")
	}
	return fileName, raw, nil
}

func (p *s3Provider) Delete(ctx context.Context, keyOrFileName string) error {
	objectKey, _, err := p.objectKeyFor(keyOrFileName)
	if err != nil {
		return err
	}
	targetURL, err := p.buildURL(objectKey, nil)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, targetURL.String(), nil)
	if err != nil {
		return err
	}
	signS3Request(req, p.cfg.S3Region, p.cfg.S3AccessKey, p.cfg.S3SecretKey, emptyPayloadSHA256Hex, time.Now())

	resp, err := p.client.Do(req)
	if err != nil {
		return fmt.Errorf("S3 删除失败: %w", err)
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	_ = resp.Body.Close()

	if resp.StatusCode >= 400 && resp.StatusCode != http.StatusNotFound {
		return formatS3Error("S3 删除失败", resp.StatusCode, body)
	}
	return nil
}

type s3ListBucketResult struct {
	IsTruncated           bool       `xml:"IsTruncated"`
	NextContinuationToken string     `xml:"NextContinuationToken"`
	Contents              []s3Object `xml:"Contents"`
}

type s3Object struct {
	Key          string `xml:"Key"`
	LastModified string `xml:"LastModified"`
	ETag         string `xml:"ETag"`
	Size         int64  `xml:"Size"`
}

type s3ErrorXML struct {
	Code    string `xml:"Code"`
	Message string `xml:"Message"`
}

func formatS3Error(action string, status int, body []byte) error {
	var parsed s3ErrorXML
	if len(body) > 0 && xml.Unmarshal(body, &parsed) == nil && (parsed.Code != "" || parsed.Message != "") {
		if parsed.Message != "" {
			return fmt.Errorf("%s (HTTP %d, %s): %s", action, status, parsed.Code, parsed.Message)
		}
		return fmt.Errorf("%s (HTTP %d, %s)", action, status, parsed.Code)
	}
	return fmt.Errorf("%s (HTTP %d)", action, status)
}

// signS3Request signs an outgoing S3 request using AWS Signature Version 4.
func signS3Request(req *http.Request, region, accessKey, secretKey, payloadHashHex string, now time.Time) {
	utcNow := now.UTC()
	amzDate := utcNow.Format("20060102T150405Z")
	dateStamp := utcNow.Format("20060102")

	host := req.Host
	if host == "" {
		host = req.URL.Host
	}
	req.Host = host
	req.Header.Set("X-Amz-Date", amzDate)
	req.Header.Set("X-Amz-Content-Sha256", payloadHashHex)

	canonicalURI := awsURIEncode(req.URL.Path, false)
	if canonicalURI == "" {
		canonicalURI = "/"
	}
	canonicalQuery := buildCanonicalQuery(req.URL.Query())

	headerMap := map[string]string{
		"host":                 strings.TrimSpace(host),
		"x-amz-content-sha256": payloadHashHex,
		"x-amz-date":           amzDate,
	}
	if ct := strings.TrimSpace(req.Header.Get("Content-Type")); ct != "" {
		headerMap["content-type"] = ct
	}

	headerKeys := make([]string, 0, len(headerMap))
	for k := range headerMap {
		headerKeys = append(headerKeys, k)
	}
	sort.Strings(headerKeys)

	var canonicalHeaders strings.Builder
	for _, k := range headerKeys {
		canonicalHeaders.WriteString(k)
		canonicalHeaders.WriteByte(':')
		canonicalHeaders.WriteString(headerMap[k])
		canonicalHeaders.WriteByte('\n')
	}
	signedHeaders := strings.Join(headerKeys, ";")

	canonicalRequest := strings.Join([]string{
		req.Method,
		canonicalURI,
		canonicalQuery,
		canonicalHeaders.String(),
		signedHeaders,
		payloadHashHex,
	}, "\n")

	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, region)
	canonicalHash := sha256.Sum256([]byte(canonicalRequest))
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		hex.EncodeToString(canonicalHash[:]),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+secretKey), dateStamp)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		accessKey,
		scope,
		signedHeaders,
		signature,
	)
	req.Header.Set("Authorization", authHeader)
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(data))
	return mac.Sum(nil)
}

func buildCanonicalQuery(q url.Values) string {
	if len(q) == 0 {
		return ""
	}
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var parts []string
	for _, k := range keys {
		vals := append([]string(nil), q[k]...)
		sort.Strings(vals)
		encKey := awsURIEncode(k, true)
		for _, v := range vals {
			parts = append(parts, encKey+"="+awsURIEncode(v, true))
		}
	}
	return strings.Join(parts, "&")
}

func awsURIEncode(input string, encodeSlash bool) string {
	var out strings.Builder
	for i := 0; i < len(input); i++ {
		c := input[i]
		if (c >= 'A' && c <= 'Z') ||
			(c >= 'a' && c <= 'z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '~' || c == '.' {
			out.WriteByte(c)
		} else if c == '/' && !encodeSlash {
			out.WriteByte(c)
		} else {
			fmt.Fprintf(&out, "%%%02X", c)
		}
	}
	return out.String()
}

// -------------------- Shared Helpers --------------------

func parseHTTPOrISO8601TimeMs(raw string) int64 {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0
	}
	layouts := []string{
		time.RFC3339Nano,
		time.RFC3339,
		time.RFC1123,
		time.RFC1123Z,
		time.RFC822,
		time.RFC822Z,
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, trimmed); err == nil {
			return t.UnixMilli()
		}
	}
	return 0
}

func sortCloudBackupItems(items []CloudBackupItem) {
	sort.Slice(items, func(i, j int) bool {
		if items[i].LastModifiedMs != items[j].LastModifiedMs {
			return items[i].LastModifiedMs > items[j].LastModifiedMs
		}
		return items[i].FileName > items[j].FileName
	})
}
