package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

// SupportInfo describes the running application build and host platform.
type SupportInfo struct {
	Version string `json:"version"`
	OS      string `json:"os"`
	Arch    string `json:"arch"`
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

// DevToolsHooks provides native WebView inspector and OS file dialog callbacks owned by the app window layer.
type DevToolsHooks struct {
	Open       func()
	Close      func()
	Toggle     func()
	IsOpen     func() bool
	SaveFile   SaveFilePicker
	SetAppIcon func(pngBytes []byte) error
}

// System exposes platform metadata, installed fonts, workspace backup import/export, and developer console controls.
type System struct {
	db             *sql.DB
	version        string
	devMode        *atomic.Bool
	devHooks       *DevToolsHooks
	saveFilePicker SaveFilePicker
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
	if hooks != nil {
		savePicker = hooks.SaveFile
	}
	return &System{
		db:             db,
		version:        version,
		devMode:        devMode,
		devHooks:       hooks,
		saveFilePicker: savePicker,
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

// SupportInfo returns application version, OS, and CPU architecture for troubleshooting and copy.
func (s *System) SupportInfo(_ context.Context) SupportInfo {
	osName := runtime.GOOS
	switch runtime.GOOS {
	case "windows":
		osName = "Windows"
	case "darwin":
		osName = "macOS"
	case "linux":
		osName = "Linux"
	}
	return SupportInfo{
		Version: s.version,
		OS:      osName,
		Arch:    runtime.GOARCH,
	}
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

// ExportWorkspace serializes all connection folders, connections, topic folders, and subscriptions as JSON.
func (s *System) ExportWorkspace(ctx context.Context) (string, error) {
	if s.db == nil {
		return "", errors.New("数据库未初始化")
	}

	bundle, err := exportWorkspaceBundle(ctx, s.db)
	if err != nil {
		return "", err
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

	result, err := importWorkspaceBundleTx(ctx, tx, bundle)
	if err != nil {
		return ImportResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return ImportResult{}, fmt.Errorf("commit workspace import: %w", err)
	}
	return result, nil
}

func importWorkspaceBundleTx(ctx context.Context, tx *sql.Tx, bundle workspaceImportBundle) (ImportResult, error) {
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
	connMap := make(map[int64]int64, len(bundle.Connections))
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
				will_qos, will_retained, will_delay_interval, notes, position
			) VALUES (NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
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
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO subscriptions (connection_id, folder_id, topic_filter, qos, alias, enabled, color, position)
			VALUES (?, NULLIF(?, 0), ?, ?, ?, ?, ?, ?)`,
			mappedConnID,
			mappedFolderID,
			filter,
			qos,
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
