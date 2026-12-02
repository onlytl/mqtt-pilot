package workspace

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"

	"mqtt-pilot/internal/mqttclient"
)

// ConnectionFolder is a directory in the connection tree. A zero ParentID denotes the root.
type ConnectionFolder struct {
	ID       int64  `json:"id"`
	ParentID int64  `json:"parentId"`
	Name     string `json:"name"`
}

// Connection stores a broker profile. A zero FolderID places it at the root.
type Connection struct {
	ID              int64  `json:"id"`
	FolderID        int64  `json:"folderId"`
	Name            string `json:"name"`
	BrokerURL       string `json:"brokerUrl"`
	Port            int    `json:"port"`
	ClientID        string `json:"clientId"`
	ProtocolVersion string `json:"protocolVersion"`
	AuthType        string `json:"authType"`
	Username        string `json:"username"`
	Password        string `json:"password"`
	CACertPath      string `json:"caCertPath"`
	ClientCertPath  string `json:"clientCertPath"`
	ClientKeyPath   string `json:"clientKeyPath"`
	TLSEnabled      bool   `json:"tlsEnabled"`
	KeepAlive       int    `json:"keepAlive"`
	ConnectTimeout  int    `json:"connectTimeout"`
	AutoReconnect   bool   `json:"autoReconnect"`
	ReconnectPeriod int    `json:"reconnectPeriod"`
	Notes           string `json:"notes"`
}

// ConnectionCatalog is a consistent snapshot of the directories and broker profiles.
type ConnectionCatalog struct {
	Folders     []ConnectionFolder `json:"folders"`
	Connections []Connection       `json:"connections"`
}

// Connections is the MyGo service for the saved connection tree.
type Connections struct {
	db *sql.DB
	rt *MQTT
}

// NewConnections creates the connection-management service for an open database.
func NewConnections(db *sql.DB) *Connections {
	return &Connections{db: db}
}

// SetRuntime attaches a live MQTT runtime so deleting a connection disconnects active sessions.
func (s *Connections) SetRuntime(rt *MQTT) {
	s.rt = rt
}

// List returns all saved directories and broker profiles.
func (s *Connections) List(ctx context.Context) (ConnectionCatalog, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read connection catalog: %w", err)
	}
	defer tx.Rollback()

	folders, err := listFolders(ctx, tx)
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read connection folders: %w", err)
	}
	connections, err := listConnections(ctx, tx)
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read saved connections: %w", err)
	}
	return ConnectionCatalog{Folders: folders, Connections: connections}, nil
}

func listFolders(ctx context.Context, tx *sql.Tx) ([]ConnectionFolder, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(parent_id, 0), name
		FROM connection_folders
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ConnectionFolder{}
	for rows.Next() {
		var item ConnectionFolder
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func listConnections(ctx context.Context, tx *sql.Tx) ([]Connection, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(folder_id, 0), name, broker_url, port, client_id, protocol_version,
		       auth_type, username, password, ca_cert_path, client_cert_path, client_key_path,
		       tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period, notes
		FROM connections
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Connection{}
	for rows.Next() {
		var item Connection
		var tlsInt, autoReconnectInt int
		if err := rows.Scan(
			&item.ID,
			&item.FolderID,
			&item.Name,
			&item.BrokerURL,
			&item.Port,
			&item.ClientID,
			&item.ProtocolVersion,
			&item.AuthType,
			&item.Username,
			&item.Password,
			&item.CACertPath,
			&item.ClientCertPath,
			&item.ClientKeyPath,
			&tlsInt,
			&item.KeepAlive,
			&item.ConnectTimeout,
			&autoReconnectInt,
			&item.ReconnectPeriod,
			&item.Notes,
		); err != nil {
			return nil, err
		}
		item.TLSEnabled = tlsInt != 0
		item.AutoReconnect = autoReconnectInt != 0
		items = append(items, item)
	}
	return items, rows.Err()
}

// SaveFolder creates a directory for a zero ID or updates an existing directory.
func (s *Connections) SaveFolder(ctx context.Context, folder ConnectionFolder) (ConnectionFolder, error) {
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.Name == "" {
		return ConnectionFolder{}, errors.New("请输入目录名称")
	}
	if folder.ID == 0 {
		err := s.db.QueryRowContext(ctx, `
			INSERT INTO connection_folders (parent_id, name) VALUES (NULLIF(?, 0), ?) RETURNING id`,
			folder.ParentID, folder.Name).Scan(&folder.ID)
		if err != nil {
			return ConnectionFolder{}, fmt.Errorf("save connection folder: %w", err)
		}
		return folder, nil
	}

	// Check the destination's ancestor chain in the same statement as the move.
	// UNION also terminates if existing data has an invalid cycle.
	err := s.db.QueryRowContext(ctx, `
		WITH RECURSIVE ancestors(id) AS (
			SELECT NULLIF(?, 0)
			UNION
			SELECT parent_id FROM connection_folders JOIN ancestors USING (id) WHERE parent_id IS NOT NULL
		)
		UPDATE connection_folders SET parent_id = NULLIF(?, 0), name = ?
		WHERE id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
		RETURNING id`, folder.ParentID, folder.ParentID, folder.Name, folder.ID).Scan(&folder.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return ConnectionFolder{}, errors.New("目录不存在，或目标目录位于当前目录内")
	}
	if err != nil {
		return ConnectionFolder{}, fmt.Errorf("update connection folder: %w", err)
	}
	return folder, nil
}

// SaveConnection creates a profile for a zero ID or updates an existing profile.
func (s *Connections) SaveConnection(ctx context.Context, connection Connection) (Connection, error) {
	prepared, _, err := prepareConnection(connection, true)
	if err != nil {
		return Connection{}, err
	}

	tlsInt := boolToInt(prepared.TLSEnabled)
	autoReconnectInt := boolToInt(prepared.AutoReconnect)

	statement := `INSERT INTO connections (
		folder_id, name, broker_url, port, client_id, protocol_version,
		auth_type, username, password, ca_cert_path, client_cert_path, client_key_path,
		tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period, notes
	) VALUES (NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
	args := []any{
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
		tlsInt,
		prepared.KeepAlive,
		prepared.ConnectTimeout,
		autoReconnectInt,
		prepared.ReconnectPeriod,
		prepared.Notes,
	}
	if prepared.ID != 0 {
		statement = `UPDATE connections SET
			folder_id = NULLIF(?, 0), name = ?, broker_url = ?, port = ?, client_id = ?, protocol_version = ?,
			auth_type = ?, username = ?, password = ?, ca_cert_path = ?, client_cert_path = ?, client_key_path = ?,
			tls_enabled = ?, keep_alive = ?, connect_timeout = ?, auto_reconnect = ?, reconnect_period = ?, notes = ?
			WHERE id = ? RETURNING id`
		args = append(args, prepared.ID)
	}
	if err := s.db.QueryRowContext(ctx, statement, args...).Scan(&prepared.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Connection{}, errors.New("连接已不存在")
		}
		return Connection{}, fmt.Errorf("save broker connection: %w", err)
	}
	return prepared, nil
}

// TestConnection tests reachability, TLS setup, and credentials for an unsaved or saved connection profile.
func (s *Connections) TestConnection(ctx context.Context, connection Connection) error {
	prepared, fullURL, err := prepareConnection(connection, false)
	if err != nil {
		return err
	}

	var tlsCfg *tls.Config
	if prepared.TLSEnabled || prepared.AuthType == "cert" {
		tlsCfg, err = mqttclient.BuildTLSConfig(
			prepared.CACertPath,
			prepared.ClientCertPath,
			prepared.ClientKeyPath,
		)
		if err != nil {
			return err
		}
	}

	username, password := prepared.Username, prepared.Password
	if prepared.AuthType != "basic" {
		username, password = "", ""
	}

	opts := mqttclient.Options{
		BrokerURL:       fullURL,
		ClientID:        prepared.ClientID,
		Username:        username,
		Password:        password,
		TLSConfig:       tlsCfg,
		KeepAlive:       time.Duration(prepared.KeepAlive) * time.Second,
		ConnectTimeout:  time.Duration(prepared.ConnectTimeout) * time.Second,
		AutoReconnect:   false,
		ReconnectPeriod: time.Duration(prepared.ReconnectPeriod) * time.Second,
	}
	return mqttclient.TestConnect(ctx, prepared.ProtocolVersion, opts)
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func prepareConnection(connection Connection, requireName bool) (Connection, string, error) {
	connection.Name = strings.TrimSpace(connection.Name)
	connection.BrokerURL = strings.TrimSpace(connection.BrokerURL)
	connection.ClientID = strings.TrimSpace(connection.ClientID)
	connection.CACertPath = strings.TrimSpace(connection.CACertPath)
	connection.ClientCertPath = strings.TrimSpace(connection.ClientCertPath)
	connection.ClientKeyPath = strings.TrimSpace(connection.ClientKeyPath)

	if requireName && connection.Name == "" {
		return Connection{}, "", errors.New("请输入连接名称")
	}
	if connection.ClientID == "" {
		// Stay within the MQTT 3.1.1 mandatory 23-character limit for generated IDs (11 + 8 = 19).
		connection.ClientID = "mqtt-pilot-" + strings.ToLower(rand.Text()[:8])
	}
	if connection.ProtocolVersion == "" {
		connection.ProtocolVersion = "5.0"
	}

	scheme, hostOnly, embeddedPort, fullPath, err := splitBrokerURL(connection.BrokerURL, connection.TLSEnabled)
	if err != nil {
		return Connection{}, "", errors.New("请输入有效的 Broker 地址，例如 mqtt.example.com 或 192.168.1.10")
	}

	if connection.Port == 0 {
		if embeddedPort > 0 {
			connection.Port = embeddedPort
		} else {
			connection.Port = defaultPortForScheme(scheme)
		}
	}
	if connection.Port < 1 || connection.Port > 65535 {
		return Connection{}, "", errors.New("请输入有效的端口号（1-65535）")
	}

	connection.TLSEnabled = scheme == "mqtts" || scheme == "wss"
	connection.BrokerURL = scheme + "://" + hostOnly + fullPath
	fullURL := scheme + "://" + net.JoinHostPort(hostOnly, strconv.Itoa(connection.Port)) + fullPath

	if connection.AuthType == "" {
		if connection.Username != "" || connection.Password != "" {
			connection.AuthType = "basic"
		} else {
			connection.AuthType = "none"
		}
	}
	switch connection.AuthType {
	case "none", "basic", "cert":
	default:
		return Connection{}, "", errors.New("请选择有效的认证方式")
	}
	if connection.KeepAlive < 0 {
		return Connection{}, "", errors.New("Keep Alive 不能为负数")
	}
	if connection.ConnectTimeout == 0 {
		connection.ConnectTimeout = 10
	}
	if connection.ConnectTimeout < 1 {
		return Connection{}, "", errors.New("连接超时至少为 1 秒")
	}
	if connection.ReconnectPeriod <= 0 {
		connection.ReconnectPeriod = 4
	}

	if err := validateBrokerOptions(connection, fullURL); err != nil {
		return Connection{}, "", err
	}
	return connection, fullURL, nil
}

func splitBrokerURL(raw string, tlsHint bool) (scheme, hostOnly string, embeddedPort int, pathAndQuery string, err error) {
	if raw == "" {
		return "", "", 0, "", errors.New("empty broker URL")
	}
	target := raw
	if !strings.Contains(target, "://") {
		if tlsHint {
			target = "mqtts://" + target
		} else {
			target = "mqtt://" + target
		}
	}
	parsed, err := url.Parse(target)
	if err != nil || parsed.Hostname() == "" || parsed.Fragment != "" {
		return "", "", 0, "", errors.New("invalid broker URL")
	}
	if parsed.User != nil {
		return "", "", 0, "", errors.New("credentials in URL")
	}

	switch strings.ToLower(parsed.Scheme) {
	case "mqtt", "tcp":
		scheme = "mqtt"
	case "mqtts", "tls", "ssl":
		scheme = "mqtts"
	case "ws":
		scheme = "ws"
	case "wss":
		scheme = "wss"
	default:
		return "", "", 0, "", fmt.Errorf("unsupported scheme %q", parsed.Scheme)
	}

	if portStr := parsed.Port(); portStr != "" {
		if p, convErr := strconv.Atoi(portStr); convErr == nil && p >= 1 && p <= 65535 {
			embeddedPort = p
		}
	}

	hostOnly = parsed.Hostname()
	if strings.Contains(hostOnly, ":") {
		hostOnly = "[" + hostOnly + "]"
	}
	pathAndQuery = parsed.EscapedPath()
	if parsed.RawQuery != "" {
		pathAndQuery += "?" + parsed.RawQuery
	}
	return scheme, hostOnly, embeddedPort, pathAndQuery, nil
}

func defaultPortForScheme(scheme string) int {
	switch scheme {
	case "mqtts":
		return 8883
	case "ws":
		return 8083
	case "wss":
		return 8084
	default:
		return 1883
	}
}

func validateBrokerOptions(connection Connection, fullURL string) error {
	options := mqttclient.Options{
		BrokerURL:       fullURL,
		ClientID:        connection.ClientID,
		Username:        connection.Username,
		Password:        connection.Password,
		KeepAlive:       time.Duration(connection.KeepAlive) * time.Second,
		ConnectTimeout:  time.Duration(connection.ConnectTimeout) * time.Second,
		AutoReconnect:   connection.AutoReconnect,
		ReconnectPeriod: time.Duration(connection.ReconnectPeriod) * time.Second,
	}
	var err error
	switch connection.ProtocolVersion {
	case "5.0":
		_, err = options.MQTT5()
	case "3.1.1":
		_, err = options.MQTT311()
	default:
		return errors.New("请选择 MQTT 5.0 或 3.1.1")
	}
	if err != nil {
		return errors.New("请输入有效的 Broker 地址与协议（mqtt/mqtts/ws/wss）。用户名请单独填写")
	}
	return nil
}

// DeleteConnection deletes a saved profile and its associated local data.
func (s *Connections) DeleteConnection(ctx context.Context, id int64) error {
	if s.rt != nil {
		_ = s.rt.Disconnect(ctx, id)
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM connections WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete broker connection: %w", err)
	}
	return nil
}

// DeleteFolder moves its immediate contents to the parent and removes the directory atomically.
func (s *Connections) DeleteFolder(ctx context.Context, id int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("delete connection folder: %w", err)
	}
	defer tx.Rollback()

	var parentID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT parent_id FROM connection_folders WHERE id = ?`, id).Scan(&parentID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil // A repeated deletion already reached the requested state.
		}
		return fmt.Errorf("read folder parent: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE connection_folders SET parent_id = ? WHERE parent_id = ?`, parentID, id); err != nil {
		return fmt.Errorf("move child folders: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE connections SET folder_id = ? WHERE folder_id = ?`, parentID, id); err != nil {
		return fmt.Errorf("move child connections: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM connection_folders WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete connection folder: %w", err)
	}
	return tx.Commit()
}
