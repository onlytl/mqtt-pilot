package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"sync/atomic"
	"time"

	"mqtt-pilot/internal/mqttclient"
)

// SupportInfo describes the running application build, host platform, storage, and workspace summary.
type SupportInfo struct {
	Version           string `json:"version"`
	OS                string `json:"os"`
	Arch              string `json:"arch"`
	GoVersion         string `json:"goVersion"`
	MyGoVersion       string `json:"mygoVersion,omitempty"`
	GitCommit         string `json:"gitCommit,omitempty"`
	BuildTime         string `json:"buildTime,omitempty"`
	DataDir           string `json:"dataDir,omitempty"`
	DBPath            string `json:"dbPath,omitempty"`
	DBSizeBytes       int64  `json:"dbSizeBytes"`
	SchemaVersion     int64  `json:"schemaVersion"`
	ConnectionCount   int    `json:"connectionCount"`
	SubscriptionCount int    `json:"subscriptionCount"`
	MessageCount      int    `json:"messageCount"`
	TemplateCount     int    `json:"templateCount"`
}

// StorageStats reports SQLite disk footprint and row counts for storage maintenance UI.
type StorageStats struct {
	DBPath            string `json:"dbPath"`
	DBSizeBytes       int64  `json:"dbSizeBytes"`
	SchemaVersion     int64  `json:"schemaVersion"`
	ConnectionCount   int    `json:"connectionCount"`
	SubscriptionCount int    `json:"subscriptionCount"`
	MessageCount      int    `json:"messageCount"`
	TemplateCount     int    `json:"templateCount"`
	OldestMessageMs   int64  `json:"oldestMessageMs"`
}

// PruneMessagesRequest configures deleting historical messages and optional SQLite VACUUM compaction.
type PruneMessagesRequest struct {
	ConnectionID  int64 `json:"connectionId"`
	OlderThanDays int   `json:"olderThanDays"`
	Vacuum        bool  `json:"vacuum"`
}

// PruneMessagesResult reports how many messages were deleted and SQLite byte size before/after compaction.
type PruneMessagesResult struct {
	DeletedCount int64 `json:"deletedCount"`
	BeforeBytes  int64 `json:"beforeBytes"`
	AfterBytes   int64 `json:"afterBytes"`
}

// ImportResult reports how many folders, connections, subscriptions, and templates were imported.
type ImportResult struct {
	Folders          int `json:"folders"`
	Connections      int `json:"connections"`
	TopicFolders     int `json:"topicFolders"`
	Subscriptions    int `json:"subscriptions"`
	TemplateFolders  int `json:"templateFolders"`
	PublishTemplates int `json:"publishTemplates"`
}

type workspaceExportBundle struct {
	SchemaVersion     int                `json:"schemaVersion"`
	ExportedAt        string             `json:"exportedAt"`
	ConnectionFolders []ConnectionFolder `json:"connectionFolders"`
	Connections       []Connection       `json:"connections"`
	TopicFolders      []TopicFolder      `json:"topicFolders"`
	Subscriptions     []Subscription     `json:"subscriptions"`
	TemplateFolders   []TemplateFolder   `json:"templateFolders,omitempty"`
	PublishTemplates  []PublishTemplate  `json:"publishTemplates,omitempty"`
}

// SaveFileRequest describes a text export payload written via a native save dialog.
type SaveFileRequest struct {
	Title       string `json:"title"`
	DefaultName string `json:"defaultName"`
	Extension   string `json:"extension"`
	Content     string `json:"content"`
}

// SaveFileResult reports whether the user confirmed saving and the chosen file path.
type SaveFileResult struct {
	Saved bool   `json:"saved"`
	Path  string `json:"path"`
}

// SaveFilePicker prompts the user to select a destination path for saving a file.
// Returning an empty path with nil error indicates the user canceled the dialog.
type SaveFilePicker func(ctx context.Context, title, defaultName, extension string) (string, error)

// OpenFilePicker prompts the user to select an existing file on disk.
type OpenFilePicker func(ctx context.Context, title string, extensions []string) (string, error)

// DevToolsHooks provides native WebView inspector and OS file dialog callbacks owned by the app window layer.
type DevToolsHooks struct {
	Open           func()
	Close          func()
	Toggle         func()
	IsOpen         func() bool
	SaveFile       SaveFilePicker
	OpenFile       OpenFilePicker
	SetAppIcon     func(pngBytes []byte) error
	DataDir        string
	DBPath         string
	OpenPath       func(path string) error
	OpenExternal   func(url string) error
	OnProxyChanged func(cfg ProxyConfig)
}

// System exposes platform metadata, installed fonts, workspace backup import/export, and developer console controls.
type System struct {
	db             *sql.DB
	version        string
	dataDir        string
	dbPath         string
	devMode        *atomic.Bool
	devHooks       *DevToolsHooks
	saveFilePicker SaveFilePicker
	openFilePicker OpenFilePicker
}

// NewSystem creates the system utility service bound to the SQLite database.
func NewSystem(db *sql.DB, version string) *System {
	return &System{
		db:      db,
		version: version,
		devMode: &atomic.Bool{},
	}
}

// NewSystemWithDevTools creates the system utility service wired to native DevTools and file dialog controls.
func NewSystemWithDevTools(db *sql.DB, version string, devMode *atomic.Bool, hooks *DevToolsHooks) *System {
	if devMode == nil {
		devMode = &atomic.Bool{}
	}
	var savePicker SaveFilePicker
	var openPicker OpenFilePicker
	var dataDir, dbPath string
	if hooks != nil {
		savePicker = hooks.SaveFile
		openPicker = hooks.OpenFile
		dataDir = strings.TrimSpace(hooks.DataDir)
		dbPath = strings.TrimSpace(hooks.DBPath)
	}
	return &System{
		db:             db,
		version:        version,
		dataDir:        dataDir,
		dbPath:         dbPath,
		devMode:        devMode,
		devHooks:       hooks,
		saveFilePicker: savePicker,
		openFilePicker: openPicker,
	}
}

// SetDeveloperMode enables or disables developer tools access; disabling closes any open inspector.
func (s *System) SetDeveloperMode(_ context.Context, enabled bool) {
	s.devMode.Store(enabled)
	if !enabled && s.devHooks != nil && s.devHooks.IsOpen != nil && s.devHooks.IsOpen() && s.devHooks.Close != nil {
		s.devHooks.Close()
	}
}

// OpenDevTools opens the native WebView developer console when developer mode is enabled.
func (s *System) OpenDevTools(_ context.Context) error {
	if !s.devMode.Load() {
		return errors.New("请先在设置中开启开发者模式")
	}
	if s.devHooks == nil || s.devHooks.Open == nil {
		return errors.New("当前窗口尚未就绪")
	}
	s.devHooks.Open()
	return nil
}

// ToggleDevTools toggles the native WebView developer console when developer mode is enabled.
func (s *System) ToggleDevTools(_ context.Context) (bool, error) {
	if !s.devMode.Load() {
		return false, errors.New("请先在设置中开启开发者模式")
	}
	if s.devHooks == nil || s.devHooks.Toggle == nil {
		return false, errors.New("当前窗口尚未就绪")
	}
	s.devHooks.Toggle()
	if s.devHooks.IsOpen != nil {
		return s.devHooks.IsOpen(), nil
	}
	return true, nil
}

// IsDevToolsOpen reports whether the native WebView developer console is currently open.
func (s *System) IsDevToolsOpen(_ context.Context) bool {
	if s.devHooks == nil || s.devHooks.IsOpen == nil {
		return false
	}
	return s.devHooks.IsOpen()
}

// SetAppIconColor renders the application icon in the chosen color preset and applies it to the native window/Dock.
func (s *System) SetAppIconColor(_ context.Context, colorID string) error {
	if s.devHooks == nil || s.devHooks.SetAppIcon == nil {
		return nil
	}
	pngBytes, err := RenderAppIconPNG(colorID, 256)
	if err != nil {
		return err
	}
	return s.devHooks.SetAppIcon(pngBytes)
}

// SupportInfo returns application build, host platform, storage, and workspace count metadata for troubleshooting.
func (s *System) SupportInfo(ctx context.Context) SupportInfo {
	osName := runtime.GOOS
	switch runtime.GOOS {
	case "windows":
		osName = "Windows"
	case "darwin":
		osName = "macOS"
	case "linux":
		osName = "Linux"
	}

	var mygoVersion, gitCommit, buildTime string
	if bi, ok := debug.ReadBuildInfo(); ok && bi != nil {
		for _, dep := range bi.Deps {
			if dep.Path == "github.com/egoist/mygo" {
				mygoVersion = dep.Version
				break
			}
		}
		var vcsRev string
		var vcsDirty bool
		for _, setting := range bi.Settings {
			switch setting.Key {
			case "vcs.revision":
				vcsRev = setting.Value
			case "vcs.time":
				buildTime = setting.Value
			case "vcs.modified":
				vcsDirty = setting.Value == "true"
			}
		}
		if vcsRev != "" {
			if len(vcsRev) > 8 {
				vcsRev = vcsRev[:8]
			}
			if vcsDirty {
				vcsRev += "-dirty"
			}
			gitCommit = vcsRev
		}
	}

	stats, _ := s.queryStorageStats(ctx)
	dataDir := s.dataDir
	if dataDir == "" && stats.DBPath != "" {
		dataDir = filepath.Dir(stats.DBPath)
	}

	return SupportInfo{
		Version:           s.version,
		OS:                osName,
		Arch:              runtime.GOARCH,
		GoVersion:         runtime.Version(),
		MyGoVersion:       mygoVersion,
		GitCommit:         gitCommit,
		BuildTime:         buildTime,
		DataDir:           dataDir,
		DBPath:            stats.DBPath,
		DBSizeBytes:       stats.DBSizeBytes,
		SchemaVersion:     stats.SchemaVersion,
		ConnectionCount:   stats.ConnectionCount,
		SubscriptionCount: stats.SubscriptionCount,
		MessageCount:      stats.MessageCount,
		TemplateCount:     stats.TemplateCount,
	}
}

func (s *System) resolveDBPath(ctx context.Context) string {
	if s.dbPath != "" {
		return s.dbPath
	}
	if s.db == nil {
		return ""
	}
	rows, err := s.db.QueryContext(ctx, "PRAGMA database_list")
	if err != nil {
		return ""
	}
	defer rows.Close()
	for rows.Next() {
		var seq int
		var name, file string
		if scanErr := rows.Scan(&seq, &name, &file); scanErr == nil && name == "main" {
			return strings.TrimSpace(file)
		}
	}
	return ""
}

func sqliteTotalDiskBytes(dbPath string) int64 {
	if dbPath == "" || strings.HasPrefix(dbPath, ":memory:") {
		return 0
	}
	var total int64
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if info, err := os.Stat(dbPath + suffix); err == nil && !info.IsDir() {
			total += info.Size()
		}
	}
	return total
}

func (s *System) queryStorageStats(ctx context.Context) (StorageStats, error) {
	dbPath := s.resolveDBPath(ctx)
	stats := StorageStats{
		DBPath:      dbPath,
		DBSizeBytes: sqliteTotalDiskBytes(dbPath),
	}
	if s.db == nil {
		return stats, nil
	}

	_ = s.db.QueryRowContext(ctx, "SELECT COALESCE(MAX(version_id), 0) FROM goose_db_version WHERE is_applied = 1").Scan(&stats.SchemaVersion)
	_ = s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM connections").Scan(&stats.ConnectionCount)
	_ = s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM subscriptions").Scan(&stats.SubscriptionCount)
	_ = s.db.QueryRowContext(ctx, "SELECT COUNT(*), COALESCE(MIN(timestamp_ms), 0) FROM messages").Scan(&stats.MessageCount, &stats.OldestMessageMs)
	_ = s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM publish_templates").Scan(&stats.TemplateCount)
	return stats, nil
}

// GetStorageStats returns SQLite database footprint, schema version, and record counts.
func (s *System) GetStorageStats(ctx context.Context) (StorageStats, error) {
	if s.db == nil {
		return StorageStats{}, errors.New("数据库未初始化")
	}
	return s.queryStorageStats(ctx)
}

func (s *System) compactSQLite(ctx context.Context) error {
	if s.db == nil {
		return errors.New("数据库未初始化")
	}
	_, _ = s.db.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
	if _, err := s.db.ExecContext(ctx, "VACUUM"); err != nil {
		return fmt.Errorf("压缩数据库失败: %w", err)
	}
	return nil
}

// PruneMessages deletes historical messages matching age/connection filters and optionally runs SQLite VACUUM.
func (s *System) PruneMessages(ctx context.Context, req PruneMessagesRequest) (PruneMessagesResult, error) {
	if s.db == nil {
		return PruneMessagesResult{}, errors.New("数据库未初始化")
	}
	dbPath := s.resolveDBPath(ctx)
	beforeBytes := sqliteTotalDiskBytes(dbPath)

	var query strings.Builder
	var args []any
	query.WriteString("DELETE FROM messages WHERE 1=1")
	if req.ConnectionID > 0 {
		query.WriteString(" AND connection_id = ?")
		args = append(args, req.ConnectionID)
	}
	if req.OlderThanDays > 0 {
		cutoffMs := time.Now().Add(-time.Duration(req.OlderThanDays) * 24 * time.Hour).UnixMilli()
		query.WriteString(" AND timestamp_ms < ?")
		args = append(args, cutoffMs)
	}

	res, err := s.db.ExecContext(ctx, query.String(), args...)
	if err != nil {
		return PruneMessagesResult{}, fmt.Errorf("清理历史消息失败: %w", err)
	}
	deleted, _ := res.RowsAffected()

	if req.Vacuum {
		if vacErr := s.compactSQLite(ctx); vacErr != nil {
			return PruneMessagesResult{}, vacErr
		}
	}

	afterBytes := sqliteTotalDiskBytes(dbPath)
	return PruneMessagesResult{
		DeletedCount: deleted,
		BeforeBytes:  beforeBytes,
		AfterBytes:   afterBytes,
	}, nil
}

// VacuumDatabase runs WAL checkpoint and SQLite VACUUM to reclaim unused disk pages.
func (s *System) VacuumDatabase(ctx context.Context) (PruneMessagesResult, error) {
	if s.db == nil {
		return PruneMessagesResult{}, errors.New("数据库未初始化")
	}
	dbPath := s.resolveDBPath(ctx)
	beforeBytes := sqliteTotalDiskBytes(dbPath)
	if err := s.compactSQLite(ctx); err != nil {
		return PruneMessagesResult{}, err
	}
	afterBytes := sqliteTotalDiskBytes(dbPath)
	return PruneMessagesResult{
		DeletedCount: 0,
		BeforeBytes:  beforeBytes,
		AfterBytes:   afterBytes,
	}, nil
}

// OpenDataDir opens the application data directory in the OS file explorer.
func (s *System) OpenDataDir(ctx context.Context) error {
	dir := s.dataDir
	if dir == "" {
		if dbPath := s.resolveDBPath(ctx); dbPath != "" {
			dir = filepath.Dir(dbPath)
		}
	}
	if dir == "" {
		return errors.New("数据目录尚未初始化")
	}
	if s.devHooks == nil || s.devHooks.OpenPath == nil {
		return errors.New("当前环境不支持打开本地目录")
	}
	return s.devHooks.OpenPath(dir)
}

// OpenExternalURL opens an http:// or https:// URL in the user's default system browser.
func (s *System) OpenExternalURL(_ context.Context, rawURL string) error {
	trimmed := strings.TrimSpace(rawURL)
	parsed, err := url.Parse(trimmed)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return errors.New("仅允许打开 HTTP/HTTPS 链接")
	}
	if s.devHooks == nil || s.devHooks.OpenExternal == nil {
		return errors.New("当前环境不支持打开外部链接")
	}
	return s.devHooks.OpenExternal(trimmed)
}

// GetProxyConfig returns the saved outbound network proxy settings.
func (s *System) GetProxyConfig(_ context.Context) (ProxyConfig, error) {
	return loadProxyConfig(s.dataDir), nil
}

// SaveProxyConfig validates, persists, and hot-reloads the outbound HTTP proxy configuration.
func (s *System) SaveProxyConfig(_ context.Context, cfg ProxyConfig) (ProxyConfig, error) {
	saved, err := saveProxyConfig(s.dataDir, cfg)
	if err != nil {
		return ProxyConfig{}, err
	}
	if s.devHooks != nil && s.devHooks.OnProxyChanged != nil {
		s.devHooks.OnProxyChanged(saved)
	}
	return saved, nil
}

// ListSystemFonts returns sorted unique font family names installed on the host OS.
func (s *System) ListSystemFonts(_ context.Context) []string {
	return listInstalledFonts()
}

func exportWorkspaceBundle(ctx context.Context, db *sql.DB) (workspaceExportBundle, error) {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return workspaceExportBundle{}, fmt.Errorf("begin export tx: %w", err)
	}
	defer tx.Rollback()

	connFolders, err := listFolders(ctx, tx)
	if err != nil {
		return workspaceExportBundle{}, fmt.Errorf("export connection folders: %w", err)
	}
	conns, err := listConnections(ctx, tx)
	if err != nil {
		return workspaceExportBundle{}, fmt.Errorf("export connections: %w", err)
	}

	topicFolders := []TopicFolder{}
	subs := []Subscription{}
	for _, conn := range conns {
		tf, err := listTopicFolders(ctx, tx, conn.ID)
		if err != nil {
			return workspaceExportBundle{}, fmt.Errorf("export topic folders: %w", err)
		}
		topicFolders = append(topicFolders, tf...)

		sc, err := listSubscriptions(ctx, tx, conn.ID)
		if err != nil {
			return workspaceExportBundle{}, fmt.Errorf("export subscriptions: %w", err)
		}
		subs = append(subs, sc...)
	}

	templateFolders, err := listTemplateFolders(ctx, tx)
	if err != nil {
		return workspaceExportBundle{}, fmt.Errorf("export template folders: %w", err)
	}
	templates, err := listPublishTemplates(ctx, tx)
	if err != nil {
		return workspaceExportBundle{}, fmt.Errorf("export publish templates: %w", err)
	}

	return workspaceExportBundle{
		SchemaVersion:     1,
		ExportedAt:        time.Now().UTC().Format(time.RFC3339),
		ConnectionFolders: connFolders,
		Connections:       conns,
		TopicFolders:      topicFolders,
		Subscriptions:     subs,
		TemplateFolders:   templateFolders,
		PublishTemplates:  templates,
	}, nil
}

const redactedSecretValue = "***REDACTED***"

func isSensitiveHeaderKey(key string) bool {
	k := strings.ToLower(strings.TrimSpace(key))
	if k == "" {
		return false
	}
	for _, token := range []string{"auth", "token", "secret", "password", "passwd", "cookie", "key", "sig", "credential"} {
		if strings.Contains(k, token) {
			return true
		}
	}
	return false
}

func sanitizeUserPropsForExport(items []UserProperty) []UserProperty {
	if len(items) == 0 {
		return items
	}
	out := make([]UserProperty, len(items))
	for i, item := range items {
		out[i] = item
		if isSensitiveHeaderKey(item.Key) && item.Value != "" {
			out[i].Value = redactedSecretValue
		}
	}
	return out
}

func sanitizeExportBundle(bundle workspaceExportBundle) workspaceExportBundle {
	if len(bundle.Connections) == 0 {
		return bundle
	}
	sanitized := make([]Connection, len(bundle.Connections))
	for i, conn := range bundle.Connections {
		c := conn
		if c.Password != "" {
			c.Password = redactedSecretValue
		}
		c.WSHeaders = sanitizeUserPropsForExport(c.WSHeaders)
		c.ConnectUserProperties = sanitizeUserPropsForExport(c.ConnectUserProperties)
		sanitized[i] = c
	}
	bundle.Connections = sanitized
	return bundle
}

// ExportWorkspace serializes all connection folders, connections, topic folders, and subscriptions as JSON.
func (s *System) ExportWorkspace(ctx context.Context) (string, error) {
	return s.ExportWorkspaceWithOptions(ctx, false)
}

// ExportWorkspaceWithOptions serializes the workspace JSON, optionally redacting passwords and auth headers.
func (s *System) ExportWorkspaceWithOptions(ctx context.Context, sanitizeSecrets bool) (string, error) {
	if s.db == nil {
		return "", errors.New("数据库未初始化")
	}

	bundle, err := exportWorkspaceBundle(ctx, s.db)
	if err != nil {
		return "", err
	}
	if sanitizeSecrets {
		bundle = sanitizeExportBundle(bundle)
	}
	encoded, err := json.MarshalIndent(bundle, "", "  ")
	if err != nil {
		return "", fmt.Errorf("encode export json: %w", err)
	}
	return string(encoded), nil
}

// setSaveFilePicker registers the native save-file dialog callback used by SaveTextFile (unexported so mygo.Bind ignores it).
func (s *System) setSaveFilePicker(picker SaveFilePicker) {
	s.saveFilePicker = picker
}

// SaveTextFile prompts the user for a destination path and writes UTF-8 text content to disk.
func (s *System) SaveTextFile(ctx context.Context, req SaveFileRequest) (SaveFileResult, error) {
	if s.saveFilePicker == nil {
		return SaveFileResult{}, errors.New("当前窗口不支持文件保存对话框")
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "导出文件"
	}
	defaultName := strings.TrimSpace(req.DefaultName)
	if defaultName == "" {
		defaultName = "export.txt"
	}
	ext := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(req.Extension), "."))

	chosenPath, err := s.saveFilePicker(ctx, title, defaultName, ext)
	if err != nil {
		return SaveFileResult{}, err
	}
	chosenPath = strings.TrimSpace(chosenPath)
	if chosenPath == "" {
		return SaveFileResult{Saved: false, Path: ""}, nil
	}

	if ext != "" && filepath.Ext(chosenPath) == "" {
		chosenPath += "." + ext
	}
	if err := os.MkdirAll(filepath.Dir(chosenPath), 0o755); err != nil {
		return SaveFileResult{}, fmt.Errorf("create export directory: %w", err)
	}
	if err := os.WriteFile(chosenPath, []byte(req.Content), 0o644); err != nil {
		return SaveFileResult{}, fmt.Errorf("write export file: %w", err)
	}
	return SaveFileResult{Saved: true, Path: chosenPath}, nil
}

// PickCertificateFile prompts the user via native file picker to select a PEM/CRT/KEY certificate file.
func (s *System) PickCertificateFile(ctx context.Context, title string) (string, error) {
	if s.openFilePicker == nil {
		return "", errors.New("当前窗口不支持文件选择对话框")
	}
	cleanTitle := strings.TrimSpace(title)
	if cleanTitle == "" {
		cleanTitle = "选择证书或私钥文件"
	}
	return s.openFilePicker(ctx, cleanTitle, []string{"pem", "crt", "cer", "der", "key"})
}

// InspectCertificate parses a PEM certificate or key file and verifies optional hostname match against brokerHost.
func (s *System) InspectCertificate(_ context.Context, filePath, brokerHost string) (mqttclient.CertInspectResult, error) {
	return mqttclient.InspectCertificateFile(filePath, brokerHost)
}

type importedSubscription struct {
	Subscription
	Enabled *bool `json:"enabled"`
}

type importedConnection struct {
	Connection
	CleanStart *bool `json:"cleanStart"`
}

type workspaceImportBundle struct {
	SchemaVersion     int                    `json:"schemaVersion"`
	ConnectionFolders []ConnectionFolder     `json:"connectionFolders"`
	Connections       []importedConnection   `json:"connections"`
	TopicFolders      []TopicFolder          `json:"topicFolders"`
	Subscriptions     []importedSubscription `json:"subscriptions"`
	TemplateFolders   []TemplateFolder       `json:"templateFolders"`
	PublishTemplates  []PublishTemplate      `json:"publishTemplates"`
}

// ImportWorkspace imports folders, connections, topic folders, and subscriptions from an exported JSON bundle.
func (s *System) ImportWorkspace(ctx context.Context, rawJSON string) (ImportResult, error) {
	if s.db == nil {
		return ImportResult{}, errors.New("数据库未初始化")
	}
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return ImportResult{}, errors.New("导入文件内容为空")
	}

	var bundle workspaceImportBundle
	if err := json.Unmarshal([]byte(trimmed), &bundle); err != nil {
		return ImportResult{}, errors.New("导入文件不是有效的 JSON 格式")
	}
	if bundle.SchemaVersion != 0 && bundle.SchemaVersion != 1 {
		return ImportResult{}, fmt.Errorf("不支持的备份版本: %d", bundle.SchemaVersion)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ImportResult{}, fmt.Errorf("begin import tx: %w", err)
	}
	defer tx.Rollback()

	result, err := importWorkspaceBundleTx(ctx, tx, bundle, nil)
	if err != nil {
		return ImportResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return ImportResult{}, fmt.Errorf("commit workspace import: %w", err)
	}
	return result, nil
}

func importWorkspaceBundleTx(ctx context.Context, tx *sql.Tx, bundle workspaceImportBundle, connMap map[int64]int64) (ImportResult, error) {
	var result ImportResult

	// 1. Import connection folders in topological parent order.
	connFolderMap := make(map[int64]int64, len(bundle.ConnectionFolders))
	pendingConnFolders := append([]ConnectionFolder(nil), bundle.ConnectionFolders...)
	for len(pendingConnFolders) > 0 {
		progressed := false
		next := make([]ConnectionFolder, 0, len(pendingConnFolders))
		for _, folder := range pendingConnFolders {
			name := strings.TrimSpace(folder.Name)
			if name == "" {
				continue
			}
			var parentID int64
			if folder.ParentID != 0 {
				mapped, ok := connFolderMap[folder.ParentID]
				if !ok {
					next = append(next, folder)
					continue
				}
				parentID = mapped
			}
			var newID int64
			if err := tx.QueryRowContext(ctx, `
				INSERT INTO connection_folders (parent_id, name, position) VALUES (NULLIF(?, 0), ?, ?) RETURNING id`,
				parentID, name, folder.Position).Scan(&newID); err != nil {
				return ImportResult{}, fmt.Errorf("import connection folder: %w", err)
			}
			connFolderMap[folder.ID] = newID
			result.Folders++
			progressed = true
		}
		if !progressed {
			// Break remaining cycles by placing remaining folders at root.
			for _, folder := range next {
				name := strings.TrimSpace(folder.Name)
				if name == "" {
					continue
				}
				var newID int64
				if err := tx.QueryRowContext(ctx, `
					INSERT INTO connection_folders (parent_id, name, position) VALUES (NULL, ?, ?) RETURNING id`,
					name, folder.Position).Scan(&newID); err != nil {
					return ImportResult{}, fmt.Errorf("import connection folder: %w", err)
				}
				connFolderMap[folder.ID] = newID
				result.Folders++
			}
			break
		}
		pendingConnFolders = next
	}

	// 2. Import connections.
	if connMap == nil {
		connMap = make(map[int64]int64, len(bundle.Connections))
	}
	for _, rawConn := range bundle.Connections {
		conn := rawConn.Connection
		if rawConn.CleanStart != nil {
			conn.CleanStart = *rawConn.CleanStart
		} else {
			conn.CleanStart = true
		}
		oldID := conn.ID
		conn.ID = 0
		if conn.FolderID != 0 {
			conn.FolderID = connFolderMap[conn.FolderID]
		}
		prepared, _, err := prepareConnection(conn, true)
		if err != nil {
			return ImportResult{}, fmt.Errorf("导入连接「%s」失败: %w", conn.Name, err)
		}
		var newID int64
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO connections (
				folder_id, name, broker_url, port, client_id, protocol_version,
				auth_type, username, password, ca_cert_path, client_cert_path, client_key_path,
				tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period,
				clean_start, session_expiry_interval, will_enabled, will_topic, will_payload,
				will_qos, will_retained, will_delay_interval,
				tls_insecure_skip_verify, receive_maximum, connect_user_properties_json, ws_headers_json,
				notes, position
			) VALUES (NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
			prepared.FolderID,
			prepared.Name,
			prepared.BrokerURL,
			prepared.Port,
			prepared.ClientID,
			prepared.ProtocolVersion,
			prepared.AuthType,
			prepared.Username,
			prepared.Password,
			prepared.CACertPath,
			prepared.ClientCertPath,
			prepared.ClientKeyPath,
			boolToInt(prepared.TLSEnabled),
			prepared.KeepAlive,
			prepared.ConnectTimeout,
			boolToInt(prepared.AutoReconnect),
			prepared.ReconnectPeriod,
			boolToInt(prepared.CleanStart),
			prepared.SessionExpiryInterval,
			boolToInt(prepared.WillEnabled),
			prepared.WillTopic,
			prepared.WillPayload,
			prepared.WillQoS,
			boolToInt(prepared.WillRetained),
			prepared.WillDelayInterval,
			boolToInt(prepared.TLSInsecureSkipVerify),
			prepared.ReceiveMaximum,
			encodeUserPropertiesJSON(prepared.ConnectUserProperties),
			encodeUserPropertiesJSON(prepared.WSHeaders),
			prepared.Notes,
			prepared.Position,
		).Scan(&newID); err != nil {
			return ImportResult{}, fmt.Errorf("import connection: %w", err)
		}
		connMap[oldID] = newID
		result.Connections++
	}

	// 3. Import topic folders scoped to mapped connections.
	topicFolderMap := make(map[int64]int64, len(bundle.TopicFolders))
	pendingTopicFolders := append([]TopicFolder(nil), bundle.TopicFolders...)
	for len(pendingTopicFolders) > 0 {
		progressed := false
		next := make([]TopicFolder, 0, len(pendingTopicFolders))
		for _, tf := range pendingTopicFolders {
			mappedConnID, ok := connMap[tf.ConnectionID]
			if !ok {
				continue
			}
			name := strings.TrimSpace(tf.Name)
			if name == "" {
				continue
			}
			var parentID int64
			if tf.ParentID != 0 {
				mappedParent, ok := topicFolderMap[tf.ParentID]
				if !ok {
					next = append(next, tf)
					continue
				}
				parentID = mappedParent
			}
			var newID int64
			if err := tx.QueryRowContext(ctx, `
				INSERT INTO topic_folders (connection_id, parent_id, name, position) VALUES (?, NULLIF(?, 0), ?, ?) RETURNING id`,
				mappedConnID, parentID, name, tf.Position).Scan(&newID); err != nil {
				return ImportResult{}, fmt.Errorf("import topic folder: %w", err)
			}
			topicFolderMap[tf.ID] = newID
			result.TopicFolders++
			progressed = true
		}
		if !progressed {
			for _, tf := range next {
				mappedConnID, ok := connMap[tf.ConnectionID]
				if !ok {
					continue
				}
				name := strings.TrimSpace(tf.Name)
				if name == "" {
					continue
				}
				var newID int64
				if err := tx.QueryRowContext(ctx, `
					INSERT INTO topic_folders (connection_id, parent_id, name, position) VALUES (?, NULL, ?, ?) RETURNING id`,
					mappedConnID, name, tf.Position).Scan(&newID); err != nil {
					return ImportResult{}, fmt.Errorf("import topic folder: %w", err)
				}
				topicFolderMap[tf.ID] = newID
				result.TopicFolders++
			}
			break
		}
		pendingTopicFolders = next
	}

	// 4. Import subscriptions.
	for _, sub := range bundle.Subscriptions {
		mappedConnID, ok := connMap[sub.ConnectionID]
		if !ok {
			continue
		}
		filter := strings.TrimSpace(sub.TopicFilter)
		if err := validateTopicFilter(filter); err != nil {
			return ImportResult{}, fmt.Errorf("导入订阅「%s」失败: %w", sub.TopicFilter, err)
		}
		qos := sub.QoS
		if qos < 0 || qos > 2 {
			qos = 0
		}
		var mappedFolderID int64
		if sub.FolderID != 0 {
			mappedFolderID = topicFolderMap[sub.FolderID]
		}
		enabled := true
		if sub.Enabled != nil {
			enabled = *sub.Enabled
		}
		rh := sub.RetainHandling
		if rh < 0 || rh > 2 {
			rh = 0
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO subscriptions (connection_id, folder_id, topic_filter, qos, no_local, retain_as_published, retain_handling, alias, enabled, color, position)
			VALUES (?, NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			mappedConnID,
			mappedFolderID,
			filter,
			qos,
			boolToInt(sub.NoLocal),
			boolToInt(sub.RetainAsPublished),
			rh,
			strings.TrimSpace(sub.Alias),
			boolToInt(enabled),
			normalizeSubscriptionColor(sub.Color),
			sub.Position,
		); err != nil {
			return ImportResult{}, fmt.Errorf("import subscription: %w", err)
		}
		result.Subscriptions++
	}

	// 5. Import global template folders in topological parent order.
	templateFolderMap := make(map[int64]int64, len(bundle.TemplateFolders))
	pendingTemplateFolders := append([]TemplateFolder(nil), bundle.TemplateFolders...)
	for len(pendingTemplateFolders) > 0 {
		progressed := false
		next := make([]TemplateFolder, 0, len(pendingTemplateFolders))
		for _, tf := range pendingTemplateFolders {
			name := strings.TrimSpace(tf.Name)
			if name == "" {
				continue
			}
			var parentID int64
			if tf.ParentID != 0 {
				mappedParent, ok := templateFolderMap[tf.ParentID]
				if !ok {
					next = append(next, tf)
					continue
				}
				parentID = mappedParent
			}
			newID, createdCount, err := findOrCreateTemplateFolderPath(ctx, tx, parentID, []string{name})
			if err != nil {
				return ImportResult{}, fmt.Errorf("import template folder: %w", err)
			}
			templateFolderMap[tf.ID] = newID
			result.TemplateFolders += createdCount
			progressed = true
		}
		if !progressed {
			for _, tf := range next {
				name := strings.TrimSpace(tf.Name)
				if name == "" {
					continue
				}
				newID, createdCount, err := findOrCreateTemplateFolderPath(ctx, tx, 0, []string{name})
				if err != nil {
					return ImportResult{}, fmt.Errorf("import template folder: %w", err)
				}
				templateFolderMap[tf.ID] = newID
				result.TemplateFolders += createdCount
			}
			break
		}
		pendingTemplateFolders = next
	}

	// 6. Import global publish templates (compatible with both global and legacy per-connection backups).
	for _, tpl := range bundle.PublishTemplates {
		name := strings.TrimSpace(tpl.Name)
		topic := strings.TrimSpace(tpl.Topic)
		if name == "" || topic == "" {
			continue
		}
		qos := tpl.QoS
		if qos < 0 || qos > 2 {
			qos = 0
		}
		var mappedFolderID int64
		if tpl.FolderID != 0 {
			mappedFolderID = templateFolderMap[tpl.FolderID]
		}
		normProps, err := normalizeWorkspaceProperties(tpl.Properties)
		if err != nil {
			normProps = nil
		}
		propsJSON := encodePropertiesJSON(normProps)
		updatedAt := tpl.UpdatedAt
		if updatedAt <= 0 {
			updatedAt = time.Now().UnixMilli()
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO publish_templates (folder_id, name, topic, payload, qos, retained, format, properties_json, position, updated_at)
			VALUES (
				NULLIF(?, 0),
				?,
				?,
				?,
				?,
				?,
				?,
				?,
				COALESCE((SELECT MAX(position) + 1 FROM publish_templates WHERE COALESCE(folder_id, 0) = ?), 0),
				?
			)`,
			mappedFolderID,
			name,
			topic,
			tpl.Payload,
			qos,
			boolToInt(tpl.Retained),
			normalizeTemplateFormat(tpl.Format),
			propsJSON,
			mappedFolderID,
			updatedAt,
		); err != nil {
			return ImportResult{}, fmt.Errorf("import publish template: %w", err)
		}
		result.PublishTemplates++
	}

	return result, nil
}
