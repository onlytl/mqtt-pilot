package workspace

import (
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"mqtt-pilot/internal/mqttclient"
)

// UserProperty represents an MQTT 5.0 UTF-8 key-value user property.
type UserProperty struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// MessageProperties holds MQTT 5.0 PUBLISH extended properties serialized with a message.
type MessageProperties struct {
	PayloadFormatIndicator *int           `json:"payloadFormatIndicator,omitempty"`
	ContentType            string         `json:"contentType,omitempty"`
	MessageExpiryInterval  *int           `json:"messageExpiryInterval,omitempty"`
	ResponseTopic          string         `json:"responseTopic,omitempty"`
	CorrelationData        string         `json:"correlationData,omitempty"`
	TopicAlias             *int           `json:"topicAlias,omitempty"`
	UserProperties         []UserProperty `json:"userProperties,omitempty"`
}

// Message represents a persisted or live MQTT message displayed in the UI.
type Message struct {
	ID            int64              `json:"id"`
	ConnectionID  int64              `json:"connectionId"`
	Topic         string             `json:"topic"`
	Payload       string             `json:"payload"`
	PayloadBase64 string             `json:"payloadBase64,omitempty"`
	Direction     string             `json:"direction"`
	QoS           int                `json:"qos"`
	Retained      bool               `json:"retained"`
	TimestampMs   int64              `json:"timestampMs"`
	Properties    *MessageProperties `json:"properties,omitempty"`
}

// ConnectionStateEvent reports connection lifecycle transitions to the UI.
type ConnectionStateEvent struct {
	ConnectionID int64  `json:"connectionId"`
	Status       string `json:"status"`
	Error        string `json:"error"`
}

// ConnectionDiagEvent represents one chronological connection diagnostic timeline entry.
type ConnectionDiagEvent struct {
	ID           int64  `json:"id"`
	ConnectionID int64  `json:"connectionId"`
	TimestampMs  int64  `json:"timestampMs"`
	Stage        string `json:"stage"`
	Level        string `json:"level"`
	Summary      string `json:"summary"`
	Detail       string `json:"detail,omitempty"`
	ReasonCode   *int   `json:"reasonCode,omitempty"`
	ReasonName   string `json:"reasonName,omitempty"`
	ReasonString string `json:"reasonString,omitempty"`
	DurationMs   *int64 `json:"durationMs,omitempty"`
}

// PublishRequest describes a single MQTT publish invocation from the UI.
type PublishRequest struct {
	ConnectionID  int64              `json:"connectionId"`
	Topic         string             `json:"topic"`
	Payload       string             `json:"payload"`
	PayloadBase64 string             `json:"payloadBase64,omitempty"`
	QoS           int                `json:"qos"`
	Retained      bool               `json:"retained"`
	Properties    *MessageProperties `json:"properties,omitempty"`
}

type managedSession struct {
	gen     uint64
	status  string
	session *mqttclient.Session
}

const maxDiagEventsPerConn = 300

// MQTT is the MyGo runtime service managing live broker connections, subscriptions, and messages.
type MQTT struct {
	db           *sql.DB
	onMessage    func(Message)
	onSysMessage func(Message)
	onState      func(ConnectionStateEvent)
	onDiagnostic func(ConnectionDiagEvent)

	mu           sync.Mutex
	nextGen      uint64
	nextDiagID   int64
	sessions     map[int64]*managedSession
	paused       map[int64]bool
	sysMonitored map[int64]bool
	diagnostics  map[int64][]ConnectionDiagEvent
}

// NewMQTT creates a live MQTT session manager backed by SQLite message storage.
func NewMQTT(db *sql.DB, onMessage func(Message), onState func(ConnectionStateEvent)) *MQTT {
	return NewMQTTWithHandlers(db, onMessage, nil, onState, nil)
}

// NewMQTTWithSys creates a live MQTT session manager with an optional $SYS/# telemetry callback.
func NewMQTTWithSys(
	db *sql.DB,
	onMessage func(Message),
	onSysMessage func(Message),
	onState func(ConnectionStateEvent),
) *MQTT {
	return NewMQTTWithHandlers(db, onMessage, onSysMessage, onState, nil)
}

// NewMQTTWithHandlers creates a live MQTT session manager with $SYS/# and diagnostic callbacks.
func NewMQTTWithHandlers(
	db *sql.DB,
	onMessage func(Message),
	onSysMessage func(Message),
	onState func(ConnectionStateEvent),
	onDiagnostic func(ConnectionDiagEvent),
) *MQTT {
	return &MQTT{
		db:           db,
		onMessage:    onMessage,
		onSysMessage: onSysMessage,
		onState:      onState,
		onDiagnostic: onDiagnostic,
		sessions:     make(map[int64]*managedSession),
		paused:       make(map[int64]bool),
		sysMonitored: make(map[int64]bool),
		diagnostics:  make(map[int64][]ConnectionDiagEvent),
	}
}

func (m *MQTT) emitState(ev ConnectionStateEvent) {
	if m.onState != nil {
		m.onState(ev)
	}
}

func (m *MQTT) emitMessage(msg Message) {
	if m.onMessage != nil {
		m.onMessage(msg)
	}
}

func (m *MQTT) recordDiagnostic(connectionID int64, ev mqttclient.DiagnosticEvent) {
	ts := ev.TimestampMs
	if ts <= 0 {
		ts = time.Now().UnixMilli()
	}
	m.mu.Lock()
	m.nextDiagID++
	item := ConnectionDiagEvent{
		ID:           m.nextDiagID,
		ConnectionID: connectionID,
		TimestampMs:  ts,
		Stage:        ev.Stage,
		Level:        ev.Level,
		Summary:      ev.Summary,
		Detail:       ev.Detail,
		ReasonCode:   ev.ReasonCode,
		ReasonName:   ev.ReasonName,
		ReasonString: ev.ReasonString,
		DurationMs:   ev.DurationMs,
	}
	list := append(m.diagnostics[connectionID], item)
	if len(list) > maxDiagEventsPerConn {
		list = append([]ConnectionDiagEvent(nil), list[len(list)-maxDiagEventsPerConn:]...)
	}
	m.diagnostics[connectionID] = list
	cb := m.onDiagnostic
	m.mu.Unlock()
	if cb != nil {
		cb(item)
	}
}

// ListDiagnostics returns stored chronological diagnostic events for a connection.
func (m *MQTT) ListDiagnostics(_ context.Context, connectionID int64) ([]ConnectionDiagEvent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	list := m.diagnostics[connectionID]
	out := make([]ConnectionDiagEvent, len(list))
	copy(out, list)
	return out, nil
}

// ClearDiagnostics removes recorded diagnostic events for a connection.
func (m *MQTT) ClearDiagnostics(_ context.Context, connectionID int64) error {
	m.mu.Lock()
	delete(m.diagnostics, connectionID)
	m.mu.Unlock()
	return nil
}

// ConnectionStatuses returns the live status of all active or connecting broker sessions.
func (m *MQTT) ConnectionStatuses(_ context.Context) []ConnectionStateEvent {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]ConnectionStateEvent, 0, len(m.sessions))
	for connID, entry := range m.sessions {
		out = append(out, ConnectionStateEvent{
			ConnectionID: connID,
			Status:       entry.status,
		})
	}
	return out
}

// Connect establishes a live MQTT connection and subscribes all saved topic filters for connectionID.
func (m *MQTT) Connect(ctx context.Context, connectionID int64) error {
	if m.db == nil {
		return errors.New("数据库未初始化")
	}

	conn, subs, err := m.loadConnectionAndSubs(ctx, connectionID)
	if err != nil {
		return err
	}

	prepared, fullURL, err := prepareConnection(conn, true)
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
			m.recordDiagnostic(connectionID, mqttclient.DiagnosticEvent{
				Stage:   "error",
				Level:   "error",
				Summary: "TLS configuration failed",
				Detail:  err.Error(),
			})
			return err
		}
		if prepared.TLSInsecureSkipVerify {
			m.recordDiagnostic(connectionID, mqttclient.DiagnosticEvent{
				Stage:   "dial",
				Level:   "warn",
				Summary: "TLS InsecureSkipVerify is enabled",
				Detail:  "Server certificate chain verification is skipped for this connection.",
			})
		}
	}

	username, password := prepared.Username, prepared.Password
	if prepared.AuthType != "basic" {
		username, password = "", ""
	}

	cleanStart := prepared.CleanStart
	opts := mqttclient.Options{
		BrokerURL:             fullURL,
		ClientID:              prepared.ClientID,
		Username:              username,
		Password:              password,
		TLSConfig:             tlsCfg,
		KeepAlive:             time.Duration(prepared.KeepAlive) * time.Second,
		ConnectTimeout:        time.Duration(prepared.ConnectTimeout) * time.Second,
		AutoReconnect:         prepared.AutoReconnect,
		ReconnectPeriod:       time.Duration(prepared.ReconnectPeriod) * time.Second,
		CleanStart:            &cleanStart,
		SessionExpiryInterval: uint32(prepared.SessionExpiryInterval),
		ReceiveMaximum:        uint16(prepared.ReceiveMaximum),
		ConnectUserProperties: toClientUserProps(prepared.ConnectUserProperties),
		WSHeaders:             toClientUserProps(prepared.WSHeaders),
		WillEnabled:           prepared.WillEnabled,
		WillTopic:             prepared.WillTopic,
		WillPayload:           prepared.WillPayload,
		WillQoS:               byte(prepared.WillQoS),
		WillRetained:          prepared.WillRetained,
		WillDelayInterval:     uint32(prepared.WillDelayInterval),
	}

	m.mu.Lock()
	initialSubs := desiredSubscriptionSpecs(subs, m.sysMonitored[connectionID])
	prev := m.sessions[connectionID]
	m.nextGen++
	gen := m.nextGen
	m.sessions[connectionID] = &managedSession{gen: gen, status: "connecting"}
	m.mu.Unlock()

	if prev != nil && prev.session != nil {
		_ = prev.session.Close(context.Background())
	}

	m.emitState(ConnectionStateEvent{ConnectionID: connectionID, Status: "connecting"})

	session, err := mqttclient.NewSession(
		ctx,
		prepared.ProtocolVersion,
		opts,
		initialSubs,
		mqttclient.SessionCallbacks{
			LoadSubscriptions: func(ctx context.Context) ([]mqttclient.SubscriptionSpec, error) {
				return m.loadDesiredSubscriptions(ctx, connectionID)
			},
			OnConnected: func() {
				m.mu.Lock()
				cur := m.sessions[connectionID]
				valid := cur != nil && cur.gen == gen
				if valid {
					cur.status = "connected"
				}
				m.mu.Unlock()
				if valid {
					m.emitState(ConnectionStateEvent{ConnectionID: connectionID, Status: "connected"})
				}
			},
			OnDisconnected: func(discErr error) {
				m.mu.Lock()
				cur := m.sessions[connectionID]
				valid := cur != nil && cur.gen == gen
				if valid {
					if prepared.AutoReconnect {
						cur.status = "connecting"
					} else {
						delete(m.sessions, connectionID)
					}
				}
				m.mu.Unlock()
				if !valid {
					return
				}
				errText := ""
				if discErr != nil {
					errText = discErr.Error()
				}
				if prepared.AutoReconnect {
					m.emitState(ConnectionStateEvent{
						ConnectionID: connectionID,
						Status:       "connecting",
						Error:        errText,
					})
				} else {
					m.emitState(ConnectionStateEvent{
						ConnectionID: connectionID,
						Status:       "disconnected",
						Error:        errText,
					})
				}
			},
			OnDiagnostic: func(ev mqttclient.DiagnosticEvent) {
				m.mu.Lock()
				cur := m.sessions[connectionID]
				valid := cur != nil && cur.gen == gen
				m.mu.Unlock()
				if valid {
					m.recordDiagnostic(connectionID, ev)
				}
			},
			OnMessage: func(incoming mqttclient.IncomingMessage) {
				m.handleIncomingMessage(connectionID, gen, incoming)
			},
		},
	)
	if err != nil {
		m.mu.Lock()
		cur := m.sessions[connectionID]
		stillCurrent := cur != nil && cur.gen == gen
		if stillCurrent {
			delete(m.sessions, connectionID)
		}
		m.mu.Unlock()
		if stillCurrent {
			m.emitState(ConnectionStateEvent{
				ConnectionID: connectionID,
				Status:       "disconnected",
				Error:        err.Error(),
			})
		}
		return err
	}

	m.mu.Lock()
	cur := m.sessions[connectionID]
	stillCurrent := cur != nil && cur.gen == gen
	if stillCurrent {
		cur.session = session
		cur.status = "connected"
	}
	m.mu.Unlock()

	if !stillCurrent {
		_ = session.Close(context.Background())
		return nil
	}

	// Catch saves made after the initial DB read but before the session was registered.
	if err := session.SyncSubscriptions(ctx); err != nil {
		m.recordDiagnostic(connectionID, mqttclient.DiagnosticEvent{
			Stage: "subscribe", Level: "error",
			Summary: "Reconcile saved subscriptions after connect failed", Detail: err.Error(),
		})
	}
	m.mu.Lock()
	cur = m.sessions[connectionID]
	connected := cur != nil && cur.gen == gen && cur.status == "connected"
	m.mu.Unlock()
	if connected {
		m.emitState(ConnectionStateEvent{ConnectionID: connectionID, Status: "connected"})
	}
	return nil
}

// Disconnect closes any active MQTT session for connectionID.
func (m *MQTT) Disconnect(ctx context.Context, connectionID int64) error {
	m.mu.Lock()
	cur := m.sessions[connectionID]
	delete(m.sessions, connectionID)
	delete(m.sysMonitored, connectionID)
	m.mu.Unlock()

	if cur != nil && cur.session != nil {
		_ = cur.session.Close(ctx)
	}
	m.emitState(ConnectionStateEvent{ConnectionID: connectionID, Status: "disconnected"})
	return nil
}

// CloseAll disconnects every active MQTT session during application shutdown.
func (m *MQTT) CloseAll() {
	m.mu.Lock()
	sessions := make([]*mqttclient.Session, 0, len(m.sessions))
	for _, entry := range m.sessions {
		if entry.session != nil {
			sessions = append(sessions, entry.session)
		}
	}
	clear(m.sessions)
	clear(m.sysMonitored)
	m.mu.Unlock()

	for _, s := range sessions {
		_ = s.Close(context.Background())
	}
}

// SetSysMonitor subscribes or unsubscribes $SYS/# telemetry for connectionID on the active session.
func (m *MQTT) SetSysMonitor(ctx context.Context, connectionID int64, enabled bool) error {
	m.mu.Lock()
	cur := m.sessions[connectionID]
	var session *mqttclient.Session
	if cur != nil {
		session = cur.session
	}
	if enabled && (session == nil || cur.status != "connected") {
		m.mu.Unlock()
		return errors.New("当前连接尚未建立，请先连接 Broker")
	}
	previous := m.sysMonitored[connectionID]
	if enabled {
		m.sysMonitored[connectionID] = true
	} else {
		delete(m.sysMonitored, connectionID)
	}
	m.mu.Unlock()

	if session != nil {
		if err := session.SyncSubscriptions(ctx); err != nil {
			m.mu.Lock()
			if m.sessions[connectionID] == cur && m.sysMonitored[connectionID] == enabled {
				if previous {
					m.sysMonitored[connectionID] = true
				} else {
					delete(m.sysMonitored, connectionID)
				}
			}
			m.mu.Unlock()
			return fmt.Errorf("同步 $SYS/# 系统主题失败: %w", err)
		}
	}
	return nil
}

// SysMonitorStatus returns whether $SYS/# monitoring is currently active for connectionID.
func (m *MQTT) SysMonitorStatus(_ context.Context, connectionID int64) bool {
	return m.isSysMonitored(connectionID)
}

func (m *MQTT) isSysMonitored(connectionID int64) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sysMonitored[connectionID]
}

// SetReceivePaused pauses or resumes storing/forwarding incoming broker messages for connectionID.
func (m *MQTT) SetReceivePaused(_ context.Context, connectionID int64, paused bool) {
	m.mu.Lock()
	if paused {
		m.paused[connectionID] = true
	} else {
		delete(m.paused, connectionID)
	}
	m.mu.Unlock()
}

// Publish sends an MQTT message over the live session and persists it to SQLite.
func (m *MQTT) Publish(ctx context.Context, req PublishRequest) (Message, error) {
	topic := strings.TrimSpace(req.Topic)
	if topic == "" {
		return Message{}, errors.New("请输入发布主题")
	}
	if req.QoS < 0 || req.QoS > 2 {
		return Message{}, errors.New("请选择 QoS 0、1 或 2")
	}

	props, err := normalizeWorkspaceProperties(req.Properties)
	if err != nil {
		return Message{}, err
	}

	rawPayload := []byte(req.Payload)
	if b64 := strings.TrimSpace(req.PayloadBase64); b64 != "" {
		decoded, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			return Message{}, fmt.Errorf("二进制载荷 Base64 解码失败: %w", err)
		}
		rawPayload = decoded
	}

	m.mu.Lock()
	cur := m.sessions[req.ConnectionID]
	var session *mqttclient.Session
	if cur != nil && cur.status == "connected" {
		session = cur.session
	}
	m.mu.Unlock()

	if session == nil {
		return Message{}, errors.New("当前连接尚未建立，请先连接 Broker")
	}

	if err := session.PublishWithProperties(
		ctx,
		topic,
		rawPayload,
		byte(req.QoS),
		req.Retained,
		toClientMessageProperties(props),
	); err != nil {
		return Message{}, fmt.Errorf("发布消息失败: %w", err)
	}

	payloadBase64 := ""
	if len(rawPayload) > 0 {
		payloadBase64 = base64.StdEncoding.EncodeToString(rawPayload)
	}
	msg := Message{
		ConnectionID:  req.ConnectionID,
		Topic:         topic,
		Payload:       string(rawPayload),
		PayloadBase64: payloadBase64,
		Direction:     "published",
		QoS:           req.QoS,
		Retained:      req.Retained,
		TimestampMs:   time.Now().UnixMilli(),
		Properties:    props,
	}
	if m.db != nil {
		saved, err := m.insertMessage(ctx, msg, rawPayload)
		if err != nil {
			return Message{}, err
		}
		return saved, nil
	}
	return msg, nil
}

// ListMessages returns recent persisted messages for connectionID ordered newest-first.
func (m *MQTT) ListMessages(ctx context.Context, connectionID int64, limit int) ([]Message, error) {
	if m.db == nil {
		return []Message{}, nil
	}
	if limit <= 0 || limit > 2000 {
		limit = 500
	}

	rows, err := m.db.QueryContext(ctx, `
		SELECT id, connection_id, topic, payload, direction, qos, retained, timestamp_ms, properties_json
		FROM messages
		WHERE connection_id = ?
		ORDER BY timestamp_ms DESC, id DESC
		LIMIT ?`, connectionID, limit)
	if err != nil {
		return nil, fmt.Errorf("read messages: %w", err)
	}
	defer rows.Close()

	items := []Message{}
	for rows.Next() {
		var msg Message
		var payloadBytes []byte
		var retainedInt int
		var propsJSON string
		if err := rows.Scan(
			&msg.ID,
			&msg.ConnectionID,
			&msg.Topic,
			&payloadBytes,
			&msg.Direction,
			&msg.QoS,
			&retainedInt,
			&msg.TimestampMs,
			&propsJSON,
		); err != nil {
			return nil, fmt.Errorf("scan message: %w", err)
		}
		msg.Payload = string(payloadBytes)
		if len(payloadBytes) > 0 {
			msg.PayloadBase64 = base64.StdEncoding.EncodeToString(payloadBytes)
		}
		msg.Retained = retainedInt != 0
		msg.Properties = decodePropertiesJSON(propsJSON)
		items = append(items, msg)
	}
	return items, rows.Err()
}

// ClearMessages deletes all persisted messages for connectionID.
func (m *MQTT) ClearMessages(ctx context.Context, connectionID int64) error {
	if m.db == nil {
		return nil
	}
	if _, err := m.db.ExecContext(ctx, `DELETE FROM messages WHERE connection_id = ?`, connectionID); err != nil {
		return fmt.Errorf("clear messages: %w", err)
	}
	return nil
}

// ClearMessagesByTopicFilters deletes persisted messages for connectionID matching any filter in filters.
func (m *MQTT) ClearMessagesByTopicFilters(ctx context.Context, connectionID int64, filters []string) error {
	if m.db == nil || len(filters) == 0 {
		return nil
	}
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin scoped clear tx: %w", err)
	}
	defer tx.Rollback()

	rows, err := tx.QueryContext(ctx, `SELECT id, topic FROM messages WHERE connection_id = ?`, connectionID)
	if err != nil {
		return fmt.Errorf("query scoped messages: %w", err)
	}
	var ids []int64
	for rows.Next() {
		var id int64
		var topic string
		if err := rows.Scan(&id, &topic); err != nil {
			rows.Close()
			return fmt.Errorf("scan scoped message: %w", err)
		}
		for _, filter := range filters {
			if matchesTopicFilter(topic, filter) {
				ids = append(ids, id)
				break
			}
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("iterate scoped messages: %w", err)
	}
	rows.Close()

	if len(ids) > 0 {
		stmt, err := tx.PrepareContext(ctx, `DELETE FROM messages WHERE connection_id = ? AND id = ?`)
		if err != nil {
			return fmt.Errorf("prepare scoped delete: %w", err)
		}
		defer stmt.Close()
		for _, id := range ids {
			if _, err := stmt.ExecContext(ctx, connectionID, id); err != nil {
				return fmt.Errorf("delete scoped message: %w", err)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit scoped clear: %w", err)
	}
	return nil
}

func stripSharePrefix(filter string) string {
	if rest, ok := strings.CutPrefix(filter, "$share/"); ok {
		group, topic, hasSep := strings.Cut(rest, "/")
		if hasSep && group != "" && topic != "" {
			return topic
		}
	}
	return filter
}

func matchesTopicFilter(topic, filter string) bool {
	if topic == "" || filter == "" {
		return false
	}
	effectiveFilter := stripSharePrefix(filter)
	if strings.HasPrefix(topic, "$SYS") && (strings.HasPrefix(effectiveFilter, "+") || strings.HasPrefix(effectiveFilter, "#")) {
		return false
	}
	if effectiveFilter == "#" {
		return true
	}

	topicLevels := strings.Split(topic, "/")
	filterLevels := strings.Split(effectiveFilter, "/")

	for i, fl := range filterLevels {
		if fl == "#" {
			return true
		}
		if i >= len(topicLevels) {
			return false
		}
		if fl != "+" && fl != topicLevels[i] {
			return false
		}
	}
	return len(topicLevels) == len(filterLevels)
}

// SyncSubscription applies updated saved subscriptions to the live MQTT session.
func (m *MQTT) SyncSubscription(ctx context.Context, connectionID int64, oldFilter, newFilter string, qos int) error {
	return m.syncSavedSubscriptions(ctx, connectionID)
}

func (m *MQTT) syncSubscriptionSpec(
	ctx context.Context,
	connectionID int64,
	_ string,
	_ mqttclient.SubscriptionSpec,
) error {
	return m.syncSavedSubscriptions(ctx, connectionID)
}

// RemoveSubscription removes any topic filter no longer used by saved subscriptions.
func (m *MQTT) RemoveSubscription(ctx context.Context, connectionID int64, topicFilter string) error {
	if topicFilter == "" {
		return nil
	}
	return m.syncSavedSubscriptions(ctx, connectionID)
}

func (m *MQTT) syncSavedSubscriptions(ctx context.Context, connectionID int64) error {
	m.mu.Lock()
	var session *mqttclient.Session
	if cur := m.sessions[connectionID]; cur != nil {
		session = cur.session
	}
	m.mu.Unlock()
	if session == nil {
		return nil
	}
	return session.SyncSubscriptions(ctx)
}

func (m *MQTT) loadDesiredSubscriptions(ctx context.Context, connectionID int64) ([]mqttclient.SubscriptionSpec, error) {
	tx, err := m.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, fmt.Errorf("read subscriptions: %w", err)
	}
	defer tx.Rollback()
	subs, err := listSubscriptions(ctx, tx, connectionID)
	if err != nil {
		return nil, fmt.Errorf("read subscriptions: %w", err)
	}
	return desiredSubscriptionSpecs(subs, m.isSysMonitored(connectionID)), nil
}

func desiredSubscriptionSpecs(subs []Subscription, monitorSys bool) []mqttclient.SubscriptionSpec {
	specs := make([]mqttclient.SubscriptionSpec, 0, len(subs)+1)
	for _, sub := range subs {
		if !sub.Enabled {
			continue
		}
		if sub.TopicFilter == "$SYS/#" {
			monitorSys = false // Keep the explicit subscription's options.
		}
		specs = append(specs, toClientSubSpec(sub))
	}
	if monitorSys {
		specs = append(specs, mqttclient.SubscriptionSpec{TopicFilter: "$SYS/#"})
	}
	return specs
}

func (m *MQTT) hasExplicitSysSubscription(ctx context.Context, connectionID int64, topic string) bool {
	if m.db == nil {
		return false
	}
	rows, err := m.db.QueryContext(ctx, `
		SELECT topic_filter FROM subscriptions
		WHERE connection_id = ? AND enabled = 1 AND topic_filter LIKE '$SYS%'`,
		connectionID)
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var filter string
		if err := rows.Scan(&filter); err != nil {
			continue
		}
		if matchesTopicFilter(topic, filter) {
			return true
		}
	}
	return false
}

func (m *MQTT) handleIncomingMessage(connectionID int64, gen uint64, incoming mqttclient.IncomingMessage) {
	m.mu.Lock()
	cur := m.sessions[connectionID]
	valid := cur != nil && cur.gen == gen
	paused := m.paused[connectionID]
	sysMon := m.sysMonitored[connectionID]
	onSys := m.onSysMessage
	m.mu.Unlock()

	if !valid {
		return
	}

	payloadBase64 := ""
	if len(incoming.Payload) > 0 {
		payloadBase64 = base64.StdEncoding.EncodeToString(incoming.Payload)
	}
	isSys := incoming.Topic == "$SYS" || strings.HasPrefix(incoming.Topic, "$SYS/")
	msg := Message{
		ConnectionID:  connectionID,
		Topic:         incoming.Topic,
		Payload:       string(incoming.Payload),
		PayloadBase64: payloadBase64,
		Direction:     "received",
		QoS:           int(incoming.QoS),
		Retained:      incoming.Retained,
		TimestampMs:   incoming.TimestampMs,
		Properties:    fromClientMessageProperties(incoming.Properties),
	}

	if isSys {
		if onSys != nil {
			onSys(msg)
		}
		if sysMon {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			explicit := m.hasExplicitSysSubscription(ctx, connectionID, incoming.Topic)
			cancel()
			if !explicit {
				return
			}
		}
	}

	if paused {
		return
	}

	if m.db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		saved, err := m.insertMessage(ctx, msg, incoming.Payload)
		cancel()
		if err == nil {
			msg = saved
		}
	}
	m.emitMessage(msg)
}

func (m *MQTT) insertMessage(ctx context.Context, msg Message, rawPayload []byte) (Message, error) {
	retainedInt := boolToInt(msg.Retained)
	propsJSON := encodePropertiesJSON(msg.Properties)
	err := m.db.QueryRowContext(ctx, `
		INSERT INTO messages (connection_id, topic, payload, direction, qos, retained, timestamp_ms, properties_json)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		RETURNING id`,
		msg.ConnectionID,
		msg.Topic,
		rawPayload,
		msg.Direction,
		msg.QoS,
		retainedInt,
		msg.TimestampMs,
		propsJSON,
	).Scan(&msg.ID)
	if err != nil {
		return Message{}, fmt.Errorf("save message: %w", err)
	}
	return msg, nil
}

func normalizeWorkspaceProperties(raw *MessageProperties) (*MessageProperties, error) {
	if raw == nil {
		return nil, nil
	}
	out := &MessageProperties{
		ContentType:     strings.TrimSpace(raw.ContentType),
		ResponseTopic:   strings.TrimSpace(raw.ResponseTopic),
		CorrelationData: raw.CorrelationData,
	}
	if raw.PayloadFormatIndicator != nil {
		if *raw.PayloadFormatIndicator != 0 && *raw.PayloadFormatIndicator != 1 {
			return nil, errors.New("Payload Format Indicator 必须为 0 或 1")
		}
		v := *raw.PayloadFormatIndicator
		out.PayloadFormatIndicator = &v
	}
	if raw.MessageExpiryInterval != nil {
		if *raw.MessageExpiryInterval < 0 {
			return nil, errors.New("Message Expiry Interval 不能为负数")
		}
		v := *raw.MessageExpiryInterval
		out.MessageExpiryInterval = &v
	}
	if raw.TopicAlias != nil {
		if *raw.TopicAlias < 1 || *raw.TopicAlias > 65535 {
			return nil, errors.New("Topic Alias 范围须在 1 到 65535 之间")
		}
		v := *raw.TopicAlias
		out.TopicAlias = &v
	}
	if len(raw.UserProperties) > 0 {
		userProps := make([]UserProperty, 0, len(raw.UserProperties))
		for _, item := range raw.UserProperties {
			key := strings.TrimSpace(item.Key)
			if key == "" {
				continue
			}
			userProps = append(userProps, UserProperty{Key: key, Value: item.Value})
		}
		if len(userProps) > 0 {
			out.UserProperties = userProps
		}
	}
	if out.PayloadFormatIndicator == nil &&
		out.ContentType == "" &&
		out.MessageExpiryInterval == nil &&
		out.ResponseTopic == "" &&
		out.CorrelationData == "" &&
		out.TopicAlias == nil &&
		len(out.UserProperties) == 0 {
		return nil, nil
	}
	return out, nil
}

func toClientMessageProperties(props *MessageProperties) *mqttclient.MessageProperties {
	if props == nil {
		return nil
	}
	out := &mqttclient.MessageProperties{
		ContentType:     props.ContentType,
		ResponseTopic:   props.ResponseTopic,
		CorrelationData: props.CorrelationData,
	}
	if props.PayloadFormatIndicator != nil && (*props.PayloadFormatIndicator == 0 || *props.PayloadFormatIndicator == 1) {
		v := byte(*props.PayloadFormatIndicator)
		out.PayloadFormatIndicator = &v
	}
	if props.MessageExpiryInterval != nil && *props.MessageExpiryInterval >= 0 {
		v := uint32(*props.MessageExpiryInterval)
		out.MessageExpiryInterval = &v
	}
	if props.TopicAlias != nil && *props.TopicAlias >= 1 && *props.TopicAlias <= 65535 {
		v := uint16(*props.TopicAlias)
		out.TopicAlias = &v
	}
	if len(props.UserProperties) > 0 {
		out.UserProperties = make([]mqttclient.UserProperty, 0, len(props.UserProperties))
		for _, item := range props.UserProperties {
			out.UserProperties = append(out.UserProperties, mqttclient.UserProperty{
				Key:   item.Key,
				Value: item.Value,
			})
		}
	}
	if out.IsEmpty() {
		return nil
	}
	return out
}

func fromClientMessageProperties(props *mqttclient.MessageProperties) *MessageProperties {
	if props == nil || props.IsEmpty() {
		return nil
	}
	out := &MessageProperties{
		ContentType:     props.ContentType,
		ResponseTopic:   props.ResponseTopic,
		CorrelationData: props.CorrelationData,
	}
	if props.PayloadFormatIndicator != nil {
		v := int(*props.PayloadFormatIndicator)
		out.PayloadFormatIndicator = &v
	}
	if props.MessageExpiryInterval != nil {
		v := int(*props.MessageExpiryInterval)
		out.MessageExpiryInterval = &v
	}
	if props.TopicAlias != nil && *props.TopicAlias > 0 {
		v := int(*props.TopicAlias)
		out.TopicAlias = &v
	}
	if len(props.UserProperties) > 0 {
		out.UserProperties = make([]UserProperty, 0, len(props.UserProperties))
		for _, item := range props.UserProperties {
			out.UserProperties = append(out.UserProperties, UserProperty{
				Key:   item.Key,
				Value: item.Value,
			})
		}
	}
	return out
}

func encodePropertiesJSON(props *MessageProperties) string {
	if props == nil {
		return ""
	}
	normalized, err := normalizeWorkspaceProperties(props)
	if err != nil || normalized == nil {
		return ""
	}
	raw, err := json.Marshal(normalized)
	if err != nil {
		return ""
	}
	return string(raw)
}

func decodePropertiesJSON(raw string) *MessageProperties {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	var parsed MessageProperties
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return nil
	}
	normalized, err := normalizeWorkspaceProperties(&parsed)
	if err != nil {
		return nil
	}
	return normalized
}

func loadConnectionRow(ctx context.Context, tx *sql.Tx, connectionID int64) (Connection, error) {
	var item Connection
	var tlsInt, tlsInsecureInt, autoReconnectInt, cleanStartInt, willEnabledInt, willRetainedInt int
	var connectPropsJSON, wsHeadersJSON string
	err := tx.QueryRowContext(ctx, `
		SELECT id, COALESCE(folder_id, 0), name, broker_url, port, client_id, protocol_version,
		       auth_type, username, password, ca_cert_path, client_cert_path, client_key_path,
		       tls_enabled, tls_insecure_skip_verify, keep_alive, connect_timeout, auto_reconnect,
		       reconnect_period, clean_start, session_expiry_interval, receive_maximum,
		       connect_user_properties_json, ws_headers_json, will_enabled, will_topic,
		       will_payload, will_qos, will_retained, will_delay_interval, notes
		FROM connections
		WHERE id = ?`, connectionID).Scan(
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
		&tlsInsecureInt,
		&item.KeepAlive,
		&item.ConnectTimeout,
		&autoReconnectInt,
		&item.ReconnectPeriod,
		&cleanStartInt,
		&item.SessionExpiryInterval,
		&item.ReceiveMaximum,
		&connectPropsJSON,
		&wsHeadersJSON,
		&willEnabledInt,
		&item.WillTopic,
		&item.WillPayload,
		&item.WillQoS,
		&willRetainedInt,
		&item.WillDelayInterval,
		&item.Notes,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Connection{}, errors.New("连接已不存在")
	}
	if err != nil {
		return Connection{}, fmt.Errorf("read connection: %w", err)
	}
	item.TLSEnabled = tlsInt != 0
	item.TLSInsecureSkipVerify = tlsInsecureInt != 0
	item.AutoReconnect = autoReconnectInt != 0
	item.CleanStart = cleanStartInt != 0
	item.WillEnabled = willEnabledInt != 0
	item.WillRetained = willRetainedInt != 0
	item.ConnectUserProperties = decodeUserPropertiesJSON(connectPropsJSON)
	item.WSHeaders = decodeUserPropertiesJSON(wsHeadersJSON)
	return item, nil
}

func (m *MQTT) loadConnectionAndSubs(ctx context.Context, connectionID int64) (Connection, []Subscription, error) {
	tx, err := m.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return Connection{}, nil, fmt.Errorf("read connection: %w", err)
	}
	defer tx.Rollback()

	item, err := loadConnectionRow(ctx, tx, connectionID)
	if err != nil {
		return Connection{}, nil, err
	}

	subs, err := listSubscriptions(ctx, tx, connectionID)
	if err != nil {
		return Connection{}, nil, fmt.Errorf("read subscriptions: %w", err)
	}
	return item, subs, nil
}

// Unused import guards for net/strconv when refactoring helpers across package files.
var (
	_ = net.JoinHostPort
	_ = strconv.Itoa
)
