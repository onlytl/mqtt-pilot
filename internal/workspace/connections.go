package workspace

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"database/sql"
	"encoding/json"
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
	Position int    `json:"position"`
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
	AutoReconnect         bool   `json:"autoReconnect"`
	ReconnectPeriod       int    `json:"reconnectPeriod"`
	CleanStart            bool   `json:"cleanStart"`
	SessionExpiryInterval int    `json:"sessionExpiryInterval"`
	WillEnabled           bool   `json:"willEnabled"`
	WillTopic             string `json:"willTopic"`
	WillPayload           string `json:"willPayload"`
	WillQoS               int            `json:"willQos"`
	WillRetained          bool           `json:"willRetained"`
	WillDelayInterval     int            `json:"willDelayInterval"`
	TLSInsecureSkipVerify bool           `json:"tlsInsecureSkipVerify"`
	ReceiveMaximum        int            `json:"receiveMaximum"`
	ConnectUserProperties []UserProperty `json:"connectUserProperties,omitempty"`
	WSHeaders             []UserProperty `json:"wsHeaders,omitempty"`
	Notes                 string         `json:"notes"`
	Position              int            `json:"position"`
}

// ReorderNodeRequest describes moving a folder or entry to a parent directory and ordering siblings.
type ReorderNodeRequest struct {
	Kind           string  `json:"kind"`
	ID             int64   `json:"id"`
	TargetParentID int64   `json:"targetParentId"`
	OrderedIDs     []int64 `json:"orderedIds"`
}

// ConnectionCatalog is a consistent snapshot of the directories and broker profiles.
type ConnectionCatalog struct {
	Folders     []ConnectionFolder `json:"folders"`
	Connections []Connection       `json:"connections"`
}

// Connections is the MyGo service for the saved connection tree.
type Connections struct {
	db        *sql.DB
	rt        *MQTT
	simulator *Simulator
}

// NewConnections creates the connection-management service for an open database.
func NewConnections(db *sql.DB) *Connections {
	return &Connections{db: db}
}

// NewConnectionsWithSimulator also stops active simulations when deleting profiles.
func NewConnectionsWithSimulator(db *sql.DB, simulator *Simulator) *Connections {
	return &Connections{db: db, simulator: simulator}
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
		SELECT id, COALESCE(parent_id, 0), name, position
		FROM connection_folders
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ConnectionFolder{}
	for rows.Next() {
		var item ConnectionFolder
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name, &item.Position); err != nil {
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
		       tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period,
		       clean_start, session_expiry_interval, will_enabled, will_topic, will_payload,
		       will_qos, will_retained, will_delay_interval,
		       tls_insecure_skip_verify, receive_maximum, connect_user_properties_json, ws_headers_json,
		       notes, position
		FROM connections
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Connection{}
	for rows.Next() {
		var item Connection
		var tlsInt, autoReconnectInt, cleanStartInt, willEnabledInt, willRetainedInt, tlsSkipInt int
		var connectPropsJSON, wsHeadersJSON string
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
			&cleanStartInt,
			&item.SessionExpiryInterval,
			&willEnabledInt,
			&item.WillTopic,
			&item.WillPayload,
			&item.WillQoS,
			&willRetainedInt,
			&item.WillDelayInterval,
			&tlsSkipInt,
			&item.ReceiveMaximum,
			&connectPropsJSON,
			&wsHeadersJSON,
			&item.Notes,
			&item.Position,
		); err != nil {
			return nil, err
		}
		item.TLSEnabled = tlsInt != 0
		item.AutoReconnect = autoReconnectInt != 0
		item.CleanStart = cleanStartInt != 0
		item.WillEnabled = willEnabledInt != 0
		item.WillRetained = willRetainedInt != 0
		item.TLSInsecureSkipVerify = tlsSkipInt != 0
		item.ConnectUserProperties = decodeUserPropertiesJSON(connectPropsJSON)
		item.WSHeaders = decodeUserPropertiesJSON(wsHeadersJSON)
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
			INSERT INTO connection_folders (parent_id, name, position)
			VALUES (
				NULLIF(?, 0),
				?,
				COALESCE((SELECT MAX(position) + 1 FROM connection_folders WHERE COALESCE(parent_id, 0) = ?), 0)
			)
			RETURNING id, position`,
			folder.ParentID, folder.Name, folder.ParentID).Scan(&folder.ID, &folder.Position)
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
		RETURNING id, position`, folder.ParentID, folder.ParentID, folder.Name, folder.ID).Scan(&folder.ID, &folder.Position)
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
	cleanStartInt := boolToInt(prepared.CleanStart)
	willEnabledInt := boolToInt(prepared.WillEnabled)
	willRetainedInt := boolToInt(prepared.WillRetained)
	tlsSkipInt := boolToInt(prepared.TLSInsecureSkipVerify)
	connectPropsJSON := encodeUserPropertiesJSON(prepared.ConnectUserProperties)
	wsHeadersJSON := encodeUserPropertiesJSON(prepared.WSHeaders)

	statement := `INSERT INTO connections (
		folder_id, name, broker_url, port, client_id, protocol_version,
		auth_type, username, password, ca_cert_path, client_cert_path, client_key_path,
		tls_enabled, keep_alive, connect_timeout, auto_reconnect, reconnect_period,
		clean_start, session_expiry_interval, will_enabled, will_topic, will_payload,
		will_qos, will_retained, will_delay_interval,
		tls_insecure_skip_verify, receive_maximum, connect_user_properties_json, ws_headers_json,
		notes, position
	) VALUES (
		NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
		COALESCE((SELECT MAX(position) + 1 FROM connections WHERE COALESCE(folder_id, 0) = ?), 0)
	) RETURNING id, position`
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
		cleanStartInt,
		prepared.SessionExpiryInterval,
		willEnabledInt,
		prepared.WillTopic,
		prepared.WillPayload,
		prepared.WillQoS,
		willRetainedInt,
		prepared.WillDelayInterval,
		tlsSkipInt,
		prepared.ReceiveMaximum,
		connectPropsJSON,
		wsHeadersJSON,
		prepared.Notes,
		prepared.FolderID,
	}
	if prepared.ID != 0 {
		statement = `UPDATE connections SET
			folder_id = NULLIF(?, 0), name = ?, broker_url = ?, port = ?, client_id = ?, protocol_version = ?,
			auth_type = ?, username = ?, password = ?, ca_cert_path = ?, client_cert_path = ?, client_key_path = ?,
			tls_enabled = ?, keep_alive = ?, connect_timeout = ?, auto_reconnect = ?, reconnect_period = ?,
			clean_start = ?, session_expiry_interval = ?, will_enabled = ?, will_topic = ?, will_payload = ?,
			will_qos = ?, will_retained = ?, will_delay_interval = ?,
			tls_insecure_skip_verify = ?, receive_maximum = ?, connect_user_properties_json = ?, ws_headers_json = ?,
			notes = ?
			WHERE id = ? RETURNING id, position`
		args = []any{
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
			cleanStartInt,
			prepared.SessionExpiryInterval,
			willEnabledInt,
			prepared.WillTopic,
			prepared.WillPayload,
			prepared.WillQoS,
			willRetainedInt,
			prepared.WillDelayInterval,
			tlsSkipInt,
			prepared.ReceiveMaximum,
			connectPropsJSON,
			wsHeadersJSON,
			prepared.Notes,
			prepared.ID,
		}
	}
	if err := s.db.QueryRowContext(ctx, statement, args...).Scan(&prepared.ID, &prepared.Position); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Connection{}, errors.New("连接已不存在")
		}
		return Connection{}, fmt.Errorf("save broker connection: %w", err)
	}
	return prepared, nil
}

// Reorder moves a connection folder or connection profile into targetParentId and updates sibling positions.
func (s *Connections) Reorder(ctx context.Context, req ReorderNodeRequest) error {
	if req.ID <= 0 {
		return errors.New("无效的排序节点")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin connection reorder tx: %w", err)
	}
	defer tx.Rollback()

	switch req.Kind {
	case "folder":
		var movedID int64
		err := tx.QueryRowContext(ctx, `
			WITH RECURSIVE ancestors(id) AS (
				SELECT NULLIF(?, 0)
				UNION
				SELECT parent_id FROM connection_folders JOIN ancestors USING (id) WHERE parent_id IS NOT NULL
			)
			UPDATE connection_folders SET parent_id = NULLIF(?, 0)
			WHERE id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
			RETURNING id`,
			req.TargetParentID, req.TargetParentID, req.ID,
		).Scan(&movedID)
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("目录不存在，或目标目录位于当前目录内")
		}
		if err != nil {
			return fmt.Errorf("move connection folder: %w", err)
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM connection_folders
			WHERE COALESCE(parent_id, 0) = ?
			ORDER BY position, name COLLATE NOCASE, id`, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list connection folder siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan connection folder siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "connection_folders", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	case "entry":
		if req.TargetParentID != 0 {
			var exists int
			if err := tx.QueryRowContext(ctx, `SELECT 1 FROM connection_folders WHERE id = ?`, req.TargetParentID).Scan(&exists); err != nil {
				if errors.Is(err, sql.ErrNoRows) {
					return errors.New("目标目录不存在")
				}
				return fmt.Errorf("verify target connection folder: %w", err)
			}
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE connections SET folder_id = NULLIF(?, 0) WHERE id = ?`,
			req.TargetParentID, req.ID,
		)
		if err != nil {
			return fmt.Errorf("move connection: %w", err)
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			return errors.New("连接已不存在")
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM connections
			WHERE COALESCE(folder_id, 0) = ?
			ORDER BY position, name COLLATE NOCASE, id`, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list connection siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan connection siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "connections", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	default:
		return errors.New("不支持的节点类型")
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit connection reorder: %w", err)
	}
	return nil
}

func scanInt64List(rows *sql.Rows) ([]int64, error) {
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func mergeOrderedSiblingIDs(ordered []int64, existing []int64) []int64 {
	valid := make(map[int64]bool, len(existing))
	for _, id := range existing {
		valid[id] = true
	}
	seen := make(map[int64]bool, len(existing))
	merged := make([]int64, 0, len(existing))
	for _, id := range ordered {
		if valid[id] && !seen[id] {
			seen[id] = true
			merged = append(merged, id)
		}
	}
	for _, id := range existing {
		if !seen[id] {
			seen[id] = true
			merged = append(merged, id)
		}
	}
	return merged
}

func writeNormalizedPositions(ctx context.Context, tx *sql.Tx, table string, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	var query string
	switch table {
	case "connection_folders":
		query = `UPDATE connection_folders SET position = ? WHERE id = ?`
	case "connections":
		query = `UPDATE connections SET position = ? WHERE id = ?`
	case "topic_folders":
		query = `UPDATE topic_folders SET position = ? WHERE id = ?`
	case "subscriptions":
		query = `UPDATE subscriptions SET position = ? WHERE id = ?`
	case "template_folders":
		query = `UPDATE template_folders SET position = ? WHERE id = ?`
	case "publish_templates":
		query = `UPDATE publish_templates SET position = ? WHERE id = ?`
	default:
		return fmt.Errorf("invalid reorder table: %s", table)
	}
	stmt, err := tx.PrepareContext(ctx, query)
	if err != nil {
		return fmt.Errorf("prepare position update: %w", err)
	}
	defer stmt.Close()
	for pos, id := range ids {
		if _, err := stmt.ExecContext(ctx, pos, id); err != nil {
			return fmt.Errorf("update %s position: %w", table, err)
		}
	}
	return nil
}

// TestConnection tests reachability, TLS setup, and credentials for an unsaved or saved connection profile.
func (s *Connections) TestConnection(ctx context.Context, connection Connection) error {
	prepared, fullURL, err := prepareConnection(connection, false)
	if err != nil {
		return err
	}

	var tlsCfg *tls.Config
	if prepared.TLSEnabled || prepared.AuthType == "cert" {
		tlsCfg, err = mqttclient.BuildTLSConfigWithOptions(
			prepared.CACertPath,
			prepared.ClientCertPath,
			prepared.ClientKeyPath,
			prepared.TLSInsecureSkipVerify,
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
		BrokerURL:             fullURL,
		ClientID:              prepared.ClientID,
		Username:              username,
		Password:              password,
		TLSConfig:             tlsCfg,
		KeepAlive:             time.Duration(prepared.KeepAlive) * time.Second,
		ConnectTimeout:        time.Duration(prepared.ConnectTimeout) * time.Second,
		AutoReconnect:         false,
		ReconnectPeriod:       time.Duration(prepared.ReconnectPeriod) * time.Second,
		ReceiveMaximum:        uint16(prepared.ReceiveMaximum),
		ConnectUserProperties: toClientUserProps(prepared.ConnectUserProperties),
		WSHeaders:             toClientUserProps(prepared.WSHeaders),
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
	if connection.SessionExpiryInterval < 0 {
		return Connection{}, "", errors.New("Session Expiry Interval 不能为负数")
	}
	connection.WillTopic = strings.TrimSpace(connection.WillTopic)
	if connection.WillDelayInterval < 0 {
		return Connection{}, "", errors.New("Will Delay Interval 不能为负数")
	}
	if connection.ReceiveMaximum < 0 || connection.ReceiveMaximum > 65535 {
		return Connection{}, "", errors.New("Receive Maximum 范围须在 0 到 65535 之间")
	}
	connection.ConnectUserProperties = normalizeUserPropsSlice(connection.ConnectUserProperties)
	connection.WSHeaders = normalizeUserPropsSlice(connection.WSHeaders)
	if connection.WillQoS < 0 || connection.WillQoS > 2 {
		return Connection{}, "", errors.New("请选择遗嘱消息 QoS 0、1 或 2")
	}
	if connection.WillEnabled && connection.WillTopic == "" {
		return Connection{}, "", errors.New("启用遗嘱消息时请输入遗嘱主题")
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
	cleanStart := connection.CleanStart
	options := mqttclient.Options{
		BrokerURL:             fullURL,
		ClientID:              connection.ClientID,
		Username:              connection.Username,
		Password:              connection.Password,
		KeepAlive:             time.Duration(connection.KeepAlive) * time.Second,
		ConnectTimeout:        time.Duration(connection.ConnectTimeout) * time.Second,
		AutoReconnect:         connection.AutoReconnect,
		ReconnectPeriod:       time.Duration(connection.ReconnectPeriod) * time.Second,
		CleanStart:            &cleanStart,
		SessionExpiryInterval: uint32(connection.SessionExpiryInterval),
		WillEnabled:           connection.WillEnabled,
		WillTopic:             connection.WillTopic,
		WillPayload:           connection.WillPayload,
		WillQoS:               byte(connection.WillQoS),
		WillRetained:          connection.WillRetained,
		WillDelayInterval:     uint32(connection.WillDelayInterval),
		ReceiveMaximum:        uint16(connection.ReceiveMaximum),
		ConnectUserProperties: toClientUserProps(connection.ConnectUserProperties),
		WSHeaders:             toClientUserProps(connection.WSHeaders),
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

func normalizeUserPropsSlice(raw []UserProperty) []UserProperty {
	if len(raw) == 0 {
		return nil
	}
	out := make([]UserProperty, 0, len(raw))
	for _, item := range raw {
		key := strings.TrimSpace(item.Key)
		if key == "" {
			continue
		}
		out = append(out, UserProperty{Key: key, Value: item.Value})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func toClientUserProps(items []UserProperty) []mqttclient.UserProperty {
	if len(items) == 0 {
		return nil
	}
	out := make([]mqttclient.UserProperty, 0, len(items))
	for _, item := range items {
		key := strings.TrimSpace(item.Key)
		if key == "" {
			continue
		}
		out = append(out, mqttclient.UserProperty{Key: key, Value: item.Value})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func encodeUserPropertiesJSON(items []UserProperty) string {
	cleaned := normalizeUserPropsSlice(items)
	if len(cleaned) == 0 {
		return ""
	}
	raw, err := json.Marshal(cleaned)
	if err != nil {
		return ""
	}
	return string(raw)
}

func decodeUserPropertiesJSON(raw string) []UserProperty {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	var parsed []UserProperty
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return nil
	}
	return normalizeUserPropsSlice(parsed)
}

// DeleteConnection deletes a saved profile and its associated local data.
func (s *Connections) DeleteConnection(ctx context.Context, id int64) error {
	if s.simulator != nil {
		s.simulator.lifecycle.Lock()
		defer s.simulator.lifecycle.Unlock()
		s.simulator.stopAndWait(id)
	}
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
