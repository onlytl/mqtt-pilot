package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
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

// ImportResult reports how many folders, connections, and subscriptions were imported.
type ImportResult struct {
	Folders       int `json:"folders"`
	Connections   int `json:"connections"`
	TopicFolders  int `json:"topicFolders"`
	Subscriptions int `json:"subscriptions"`
}

type workspaceExportBundle struct {
	SchemaVersion     int                `json:"schemaVersion"`
	ExportedAt        string             `json:"exportedAt"`
	ConnectionFolders []ConnectionFolder `json:"connectionFolders"`
	Connections       []Connection       `json:"connections"`
	TopicFolders      []TopicFolder      `json:"topicFolders"`
	Subscriptions     []Subscription     `json:"subscriptions"`
}

// DevToolsHooks provides native WebView inspector callbacks owned by the app window layer.
type DevToolsHooks struct {
	Open   func()
	Close  func()
	Toggle func()
	IsOpen func() bool
}

// System exposes platform metadata, installed fonts, workspace backup import/export, and developer console controls.
type System struct {
	db       *sql.DB
	version  string
	devMode  *atomic.Bool
	devHooks *DevToolsHooks
}

// NewSystem creates the system utility service bound to the SQLite database.
func NewSystem(db *sql.DB, version string) *System {
	return &System{
		db:      db,
		version: version,
		devMode: &atomic.Bool{},
	}
}

// NewSystemWithDevTools creates the system utility service wired to native DevTools controls.
func NewSystemWithDevTools(db *sql.DB, version string, devMode *atomic.Bool, hooks *DevToolsHooks) *System {
	if devMode == nil {
		devMode = &atomic.Bool{}
	}
	return &System{
		db:       db,
		version:  version,
		devMode:  devMode,
		devHooks: hooks,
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

// ExportWorkspace serializes all connection folders, connections, topic folders, and subscriptions as JSON.
func (s *System) ExportWorkspace(ctx context.Context) (string, error) {
	if s.db == nil {
		return "", errors.New("数据库未初始化")
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return "", fmt.Errorf("begin export tx: %w", err)
	}
	defer tx.Rollback()

	connFolders, err := listFolders(ctx, tx)
	if err != nil {
		return "", fmt.Errorf("export connection folders: %w", err)
	}
	conns, err := listConnections(ctx, tx)
	if err != nil {
		return "", fmt.Errorf("export connections: %w", err)
	}

	topicFolders := []TopicFolder{}
	subs := []Subscription{}
	for _, conn := range conns {
		tf, err := listTopicFolders(ctx, tx, conn.ID)
		if err != nil {
			return "", fmt.Errorf("export topic folders: %w", err)
		}
		topicFolders = append(topicFolders, tf...)

		sc, err := listSubscriptions(ctx, tx, conn.ID)
		if err != nil {
			return "", fmt.Errorf("export subscriptions: %w", err)
		}
		subs = append(subs, sc...)
	}

	bundle := workspaceExportBundle{
		SchemaVersion:     1,
		ExportedAt:        time.Now().UTC().Format(time.RFC3339),
		ConnectionFolders: connFolders,
		Connections:       conns,
		TopicFolders:      topicFolders,
		Subscriptions:     subs,
	}
	encoded, err := json.MarshalIndent(bundle, "", "  ")
	if err != nil {
		return "", fmt.Errorf("encode export json: %w", err)
	}
	return string(encoded), nil
}

type importedSubscription struct {
	Subscription
	Enabled *bool `json:"enabled"`
}

type workspaceImportBundle struct {
	SchemaVersion     int                    `json:"schemaVersion"`
	ConnectionFolders []ConnectionFolder     `json:"connectionFolders"`
	Connections       []Connection           `json:"connections"`
	TopicFolders      []TopicFolder          `json:"topicFolders"`
	Subscriptions     []importedSubscription `json:"subscriptions"`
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
	for _, conn := range bundle.Connections {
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
				tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period, notes, position
			) VALUES (NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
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

	if err := tx.Commit(); err != nil {
		return ImportResult{}, fmt.Errorf("commit workspace import: %w", err)
	}
	return result, nil
}
