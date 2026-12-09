package mqttclient

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
	mqtt311 "github.com/eclipse/paho.mqtt.golang"
)

// UserProperty represents an MQTT 5.0 UTF-8 key-value user property.
type UserProperty struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// MessageProperties holds MQTT 5.0 PUBLISH extended properties.
type MessageProperties struct {
	PayloadFormatIndicator *byte          `json:"payloadFormatIndicator,omitempty"`
	ContentType            string         `json:"contentType,omitempty"`
	MessageExpiryInterval  *uint32        `json:"messageExpiryInterval,omitempty"`
	ResponseTopic          string         `json:"responseTopic,omitempty"`
	CorrelationData        string         `json:"correlationData,omitempty"`
	TopicAlias             *uint16        `json:"topicAlias,omitempty"`
	UserProperties         []UserProperty `json:"userProperties,omitempty"`
}

// IsEmpty reports whether any MQTT 5.0 extended property is populated.
func (p *MessageProperties) IsEmpty() bool {
	if p == nil {
		return true
	}
	return p.PayloadFormatIndicator == nil &&
		strings.TrimSpace(p.ContentType) == "" &&
		p.MessageExpiryInterval == nil &&
		strings.TrimSpace(p.ResponseTopic) == "" &&
		p.CorrelationData == "" &&
		p.TopicAlias == nil &&
		len(p.UserProperties) == 0
}

// IncomingMessage represents a single MQTT PUBLISH packet received from a broker.
type IncomingMessage struct {
	Topic       string
	Payload     []byte
	QoS         byte
	Retained    bool
	TimestampMs int64
	Properties  *MessageProperties
}

// SubscriptionSpec pairs a topic filter with its QoS and MQTT 5.0 subscribe options.
type SubscriptionSpec struct {
	TopicFilter       string
	QoS               byte
	NoLocal           bool
	RetainAsPublished bool
	RetainHandling    byte
}

// DiagnosticEvent captures a chronological connection handshake, subscription, disconnect, or error event.
type DiagnosticEvent struct {
	TimestampMs  int64  `json:"timestampMs"`
	Stage        string `json:"stage"` // "dial" | "connack" | "subscribe" | "unsubscribe" | "reconnect" | "disconnect" | "error"
	Level        string `json:"level"` // "info" | "success" | "warn" | "error"
	Summary      string `json:"summary"`
	Detail       string `json:"detail,omitempty"`
	ReasonCode   *int   `json:"reasonCode,omitempty"`
	ReasonName   string `json:"reasonName,omitempty"`
	ReasonString string `json:"reasonString,omitempty"`
	DurationMs   *int64 `json:"durationMs,omitempty"`
}

// SessionCallbacks delivers asynchronous transport lifecycle, diagnostic, and message events.
type SessionCallbacks struct {
	OnConnected    func()
	OnDisconnected func(err error)
	OnDiagnostic   func(ev DiagnosticEvent)
	OnMessage      func(msg IncomingMessage)
	// LoadSubscriptions reads the current desired subscriptions after reconnect.
	LoadSubscriptions func(context.Context) ([]SubscriptionSpec, error)
}

// Session manages one live MQTT 5.0 or 3.1.1 client connection.
type Session struct {
	protocolVersion string
	ctx             context.Context
	cancel          context.CancelFunc

	// Serialize reconnect reconciliation and live changes. subs holds the filters
	// that may be installed on the broker, including unacknowledged attempts.
	subMu      sync.Mutex
	subs       map[string]SubscriptionSpec
	subRetry   map[string]bool
	linkEpoch  atomic.Uint64
	readyEpoch atomic.Uint64
	linkEvents sync.Mutex // Keeps disconnect and completed-reconnect callbacks ordered.

	closing            atomic.Bool
	initialConnectDone atomic.Bool

	cm     *autopaho.ConnectionManager
	client mqtt311.Client
	cb     SessionCallbacks
}

// NewSession dials the broker, performs the MQTT CONNECT handshake, and subscribes initialSubs.
func NewSession(
	ctx context.Context,
	protocolVersion string,
	opts Options,
	initialSubs []SubscriptionSpec,
	cb SessionCallbacks,
) (*Session, error) {
	sessionCtx, cancel := context.WithCancel(context.Background())
	s := &Session{
		protocolVersion: protocolVersion,
		ctx:             sessionCtx,
		cancel:          cancel,
		subs:            make(map[string]SubscriptionSpec, len(initialSubs)),
		subRetry:        make(map[string]bool),
		cb:              cb,
	}
	for _, sub := range initialSubs {
		if sub.TopicFilter != "" {
			s.subs[sub.TopicFilter] = normalizeSubSpec(sub)
		}
	}

	var err error
	switch protocolVersion {
	case "5.0":
		err = s.startMQTT5(ctx, opts)
	case "3.1.1":
		err = s.startMQTT311(ctx, opts)
	default:
		err = errors.New("请选择 MQTT 5.0 或 3.1.1")
	}
	if err != nil {
		cancel()
		return nil, err
	}
	return s, nil
}

func normalizeSubSpec(sub SubscriptionSpec) SubscriptionSpec {
	if sub.RetainHandling > 2 {
		sub.RetainHandling = 0
	}
	return sub
}

func (s *Session) emitDiagnostic(ev DiagnosticEvent) {
	if ev.TimestampMs <= 0 {
		ev.TimestampMs = time.Now().UnixMilli()
	}
	if s.cb.OnDiagnostic != nil {
		s.cb.OnDiagnostic(ev)
	}
}

func intPtr(v int) *int       { return &v }
func int64Ptr(v int64) *int64 { return &v }

func (s *Session) subsSnapshot() []paho.SubscribeOptions {
	out := make([]paho.SubscribeOptions, 0, len(s.subs))
	for _, spec := range s.subs {
		out = append(out, paho.SubscribeOptions{
			Topic:             spec.TopicFilter,
			QoS:               spec.QoS,
			NoLocal:           spec.NoLocal,
			RetainAsPublished: spec.RetainAsPublished,
			RetainHandling:    spec.RetainHandling,
		})
	}
	return out
}

func (s *Session) subsMapSnapshot() map[string]byte {
	out := make(map[string]byte, len(s.subs))
	for filter, spec := range s.subs {
		out[filter] = spec.QoS
	}
	return out
}

func formatConnackDetails(ca *paho.Connack) (reasonCode *int, reasonName, reasonStr, detail string) {
	if ca == nil {
		return nil, "", "", ""
	}
	rc := int(ca.ReasonCode)
	reasonCode = &rc
	reasonName = MQTT5ReasonCodeName(ca.ReasonCode)
	var parts []string
	parts = append(parts, fmt.Sprintf("SessionPresent=%t", ca.SessionPresent))
	if ca.Properties != nil {
		reasonStr = strings.TrimSpace(ca.Properties.ReasonString)
		if ca.Properties.ServerKeepAlive != nil {
			parts = append(parts, fmt.Sprintf("ServerKeepAlive=%ds", *ca.Properties.ServerKeepAlive))
		}
		if ca.Properties.ReceiveMaximum != nil {
			parts = append(parts, fmt.Sprintf("ReceiveMax=%d", *ca.Properties.ReceiveMaximum))
		}
		if ca.Properties.MaximumQoS != nil {
			parts = append(parts, fmt.Sprintf("MaxQoS=%d", *ca.Properties.MaximumQoS))
		}
		if ca.Properties.AssignedClientID != "" {
			parts = append(parts, fmt.Sprintf("AssignedClientID=%s", ca.Properties.AssignedClientID))
		}
	}
	detail = strings.Join(parts, ", ")
	return reasonCode, reasonName, reasonStr, detail
}

func (s *Session) startMQTT5(connectCtx context.Context, opts Options) error {
	cfg, err := opts.MQTT5()
	if err != nil {
		return err
	}

	dialStart := time.Now()
	s.emitDiagnostic(DiagnosticEvent{
		Stage:   "dial",
		Level:   "info",
		Summary: fmt.Sprintf("MQTT 5.0 connecting to %s", opts.BrokerURL),
		Detail:  fmt.Sprintf("ClientID=%s, KeepAlive=%s, CleanStart=%t", opts.ClientID, opts.effectiveKeepAlive(), opts.effectiveCleanStart()),
	})

	errCh := make(chan error, 1)
	cfg.OnPublishReceived = []func(paho.PublishReceived) (bool, error){
		func(pr paho.PublishReceived) (bool, error) {
			if pr.Packet == nil || s.closing.Load() {
				return true, nil
			}
			if s.cb.OnMessage != nil {
				payload := make([]byte, len(pr.Packet.Payload))
				copy(payload, pr.Packet.Payload)
				s.cb.OnMessage(IncomingMessage{
					Topic:       pr.Packet.Topic,
					Payload:     payload,
					QoS:         pr.Packet.QoS,
					Retained:    pr.Packet.Retain,
					TimestampMs: time.Now().UnixMilli(),
					Properties:  extractPahoPublishProperties(pr.Packet.Properties),
				})
			}
			return true, nil
		},
	}

	cfg.OnServerDisconnect = func(d *paho.Disconnect) {
		if d == nil || s.closing.Load() {
			return
		}
		rc := int(d.ReasonCode)
		reasonName := MQTT5ReasonCodeName(d.ReasonCode)
		reasonStr := ""
		if d.Properties != nil {
			reasonStr = strings.TrimSpace(d.Properties.ReasonString)
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:        "disconnect",
			Level:        "warn",
			Summary:      fmt.Sprintf("Broker requested DISCONNECT (0x%02X %s)", d.ReasonCode, reasonName),
			ReasonCode:   &rc,
			ReasonName:   reasonName,
			ReasonString: reasonStr,
		})
	}

	cfg.OnConnectionUp = func(_ *autopaho.ConnectionManager, ca *paho.Connack) {
		if s.closing.Load() {
			return
		}
		isReconnect := s.initialConnectDone.Load()
		durMs := time.Since(dialStart).Milliseconds()
		rc, rName, rStr, detail := formatConnackDetails(ca)
		stage := "connack"
		summary := "MQTT 5.0 CONNACK received"
		if isReconnect {
			stage = "reconnect"
			summary = "MQTT 5.0 reconnected (CONNACK)"
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:        stage,
			Level:        "success",
			Summary:      summary,
			Detail:       detail,
			ReasonCode:   rc,
			ReasonName:   rName,
			ReasonString: rStr,
			DurationMs:   int64Ptr(durMs),
		})

		if !isReconnect {
			return
		}
		s.reconnectSubscriptions()
	}

	cfg.OnConnectionDown = func() bool {
		s.linkEvents.Lock()
		defer s.linkEvents.Unlock()
		s.linkEpoch.Add(1)
		if s.closing.Load() {
			return false
		}
		level := "error"
		summary := "MQTT 5.0 connection dropped"
		if opts.AutoReconnect {
			level = "warn"
			summary = fmt.Sprintf("MQTT 5.0 connection lost, reconnecting every %s", opts.effectiveReconnectPeriod())
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:   "disconnect",
			Level:   level,
			Summary: summary,
		})
		if s.initialConnectDone.Load() && s.cb.OnDisconnected != nil {
			s.cb.OnDisconnected(nil)
		}
		return opts.AutoReconnect
	}

	cfg.OnConnectError = func(connectErr error) {
		var connackErr *autopaho.ConnackError
		ev := DiagnosticEvent{
			Stage:   "error",
			Level:   "error",
			Summary: "MQTT 5.0 connect attempt failed",
			Detail:  connectErr.Error(),
		}
		if errors.As(connectErr, &connackErr) {
			rc := int(connackErr.ReasonCode)
			ev.Stage = "connack"
			ev.ReasonCode = &rc
			ev.ReasonName = MQTT5ReasonCodeName(connackErr.ReasonCode)
			ev.ReasonString = strings.TrimSpace(connackErr.Reason)
			ev.Summary = fmt.Sprintf("MQTT 5.0 CONNACK rejected (0x%02X %s)", connackErr.ReasonCode, ev.ReasonName)
		}
		s.emitDiagnostic(ev)

		select {
		case errCh <- connectErr:
		default:
		}
		if s.initialConnectDone.Load() && !opts.AutoReconnect && !s.closing.Load() && s.cb.OnDisconnected != nil {
			s.cb.OnDisconnected(connectErr)
		}
	}

	cm, err := autopaho.NewConnection(s.ctx, cfg)
	if err != nil {
		return fmt.Errorf("连接 Broker 失败: %w", err)
	}
	s.cm = cm

	timeout := opts.effectiveConnectTimeout()
	waitCtx, waitCancel := context.WithTimeout(connectCtx, timeout)
	defer waitCancel()

	awaitDone := make(chan error, 1)
	go func() {
		awaitDone <- cm.AwaitConnection(waitCtx)
	}()

	select {
	case connErr := <-errCh:
		_ = s.Close(context.Background())
		return fmt.Errorf("连接 Broker 失败: %w", connErr)
	case awaitErr := <-awaitDone:
		if awaitErr != nil {
			_ = s.Close(context.Background())
			return fmt.Errorf("连接 Broker 失败: %w", awaitErr)
		}
	case <-waitCtx.Done():
		_ = s.Close(context.Background())
		return fmt.Errorf("连接超时: %w", waitCtx.Err())
	}

	// Subscribe initial filters synchronously so subscriptions are active as soon as Connect returns.
	if subs := s.subsSnapshot(); len(subs) > 0 {
		subCtx, subCancel := context.WithTimeout(waitCtx, 10*time.Second)
		sa, subErr := cm.Subscribe(subCtx, &paho.Subscribe{Subscriptions: subs})
		subCancel()
		if err := formatSubackError(sa, subErr); err != nil {
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "subscribe",
				Level:   "error",
				Summary: fmt.Sprintf("Initial subscribe (%d filter(s)) failed", len(subs)),
				Detail:  err.Error(),
			})
			_ = s.Close(context.Background())
			return err
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:   "subscribe",
			Level:   "success",
			Summary: fmt.Sprintf("Initial subscribe confirmed (%d filter(s))", len(subs)),
			Detail:  formatSubackReasonsSummary(sa),
		})
	}

	s.readyEpoch.Store(s.linkEpoch.Add(1))
	s.initialConnectDone.Store(true)
	return nil
}

func (s *Session) startMQTT311(connectCtx context.Context, opts Options) error {
	clientOpts, err := opts.MQTT311()
	if err != nil {
		return err
	}

	dialStart := time.Now()
	s.emitDiagnostic(DiagnosticEvent{
		Stage:   "dial",
		Level:   "info",
		Summary: fmt.Sprintf("MQTT 3.1.1 connecting to %s", opts.BrokerURL),
		Detail:  fmt.Sprintf("ClientID=%s, KeepAlive=%s, CleanSession=%t", opts.ClientID, opts.effectiveKeepAlive(), opts.effectiveCleanStart()),
	})

	clientOpts.SetDefaultPublishHandler(func(_ mqtt311.Client, m mqtt311.Message) {
		if s.closing.Load() || m == nil {
			return
		}
		if s.cb.OnMessage != nil {
			raw := m.Payload()
			payload := make([]byte, len(raw))
			copy(payload, raw)
			s.cb.OnMessage(IncomingMessage{
				Topic:       m.Topic(),
				Payload:     payload,
				QoS:         m.Qos(),
				Retained:    m.Retained(),
				TimestampMs: time.Now().UnixMilli(),
			})
		}
	})

	clientOpts.SetOnConnectHandler(func(c mqtt311.Client) {
		if !s.initialConnectDone.Load() || s.closing.Load() || !c.IsConnectionOpen() {
			return
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:   "reconnect",
			Level:   "success",
			Summary: "MQTT 3.1.1 reconnected (CONNACK)",
		})
		s.reconnectSubscriptions()
	})

	clientOpts.SetConnectionLostHandler(func(c mqtt311.Client, lostErr error) {
		s.linkEvents.Lock()
		defer s.linkEvents.Unlock()
		// Paho 3.1.1 invokes this asynchronously. Ignore an old loss
		// callback if transport recovery already completed.
		if s.closing.Load() || c.IsConnectionOpen() {
			return
		}
		s.linkEpoch.Add(1)
		detail := ""
		if lostErr != nil {
			detail = lostErr.Error()
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:   "disconnect",
			Level:   "warn",
			Summary: "MQTT 3.1.1 connection lost",
			Detail:  detail,
		})
		if s.initialConnectDone.Load() && s.cb.OnDisconnected != nil {
			s.cb.OnDisconnected(lostErr)
		}
	})

	client := mqtt311.NewClient(clientOpts)
	s.client = client

	timeout := opts.effectiveConnectTimeout()
	waitCtx, waitCancel := context.WithTimeout(connectCtx, timeout)
	defer waitCancel()

	token := client.Connect()
	select {
	case <-token.Done():
		if err := token.Error(); err != nil {
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "connack",
				Level:   "error",
				Summary: "MQTT 3.1.1 connect failed",
				Detail:  err.Error(),
			})
			_ = s.Close(context.Background())
			return fmt.Errorf("连接 Broker 失败: %w", err)
		}
	case <-waitCtx.Done():
		s.emitDiagnostic(DiagnosticEvent{
			Stage:   "dial",
			Level:   "error",
			Summary: "MQTT 3.1.1 connect timed out",
			Detail:  waitCtx.Err().Error(),
		})
		_ = s.Close(context.Background())
		return fmt.Errorf("连接超时: %w", waitCtx.Err())
	}

	s.emitDiagnostic(DiagnosticEvent{
		Stage:      "connack",
		Level:      "success",
		Summary:    "MQTT 3.1.1 CONNACK accepted",
		DurationMs: int64Ptr(time.Since(dialStart).Milliseconds()),
	})

	if subs := s.subsMapSnapshot(); len(subs) > 0 {
		subToken := client.SubscribeMultiple(subs, nil)
		select {
		case <-subToken.Done():
			if _, err := mqtt311SubackResults(subToken, slices.Sorted(maps.Keys(subs))...); err != nil {
				s.emitDiagnostic(DiagnosticEvent{
					Stage:   "subscribe",
					Level:   "error",
					Summary: fmt.Sprintf("Initial subscribe (%d filter(s)) failed", len(subs)),
					Detail:  err.Error(),
				})
				_ = s.Close(context.Background())
				return fmt.Errorf("订阅初始主题失败: %w", err)
			}
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "subscribe",
				Level:   "success",
				Summary: fmt.Sprintf("Initial subscribe confirmed (%d filter(s))", len(subs)),
			})
		case <-waitCtx.Done():
			_ = s.Close(context.Background())
			return fmt.Errorf("订阅初始主题超时: %w", waitCtx.Err())
		}
	}

	s.readyEpoch.Store(s.linkEpoch.Add(1))
	s.initialConnectDone.Store(true)
	return nil
}

// SyncSubscriptions aligns an open session with the latest saved subscriptions.
// Offline changes are picked up by the reconnect path instead of failing the save.
func (s *Session) SyncSubscriptions(ctx context.Context) error {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	epoch := s.linkEpoch.Load()
	if s.closing.Load() || s.readyEpoch.Load() != epoch {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	err := s.syncSubscriptions(ctx, false, epoch)
	if s.linkEpoch.Load() != epoch {
		// A reconnect will apply the saved state to the new transport.
		return nil
	}
	return err
}

// reconnectSubscriptions runs outside Paho's callbacks so their event loops can
// receive acknowledgments while a subscription reconciliation is in flight.
func (s *Session) reconnectSubscriptions() {
	s.linkEvents.Lock()
	epoch := s.linkEpoch.Add(1)
	s.linkEvents.Unlock()
	go func() {
		s.subMu.Lock()
		if s.closing.Load() || s.linkEpoch.Load() != epoch {
			s.subMu.Unlock()
			return
		}
		ctx, cancel := context.WithTimeout(s.ctx, 10*time.Second)
		err := s.syncSubscriptions(ctx, true, epoch)
		cancel()
		if err != nil && s.linkEpoch.Load() == epoch {
			s.emitDiagnostic(DiagnosticEvent{
				Stage: "subscribe", Level: "error",
				Summary: "Reconcile subscriptions after reconnect failed", Detail: err.Error(),
			})
		}

		s.linkEvents.Lock()
		defer s.linkEvents.Unlock()
		notify := s.linkEpoch.Load() == epoch && !s.closing.Load()
		if notify {
			s.readyEpoch.Store(epoch)
		}
		s.subMu.Unlock()
		if notify && s.cb.OnConnected != nil {
			s.cb.OnConnected()
		}
	}()
}

// syncSubscriptions must be called with subMu held. Reapply desired filters on
// reconnect because the broker may have lost the previous session.
func (s *Session) syncSubscriptions(ctx context.Context, reconnect bool, epoch uint64) error {
	desired := make(map[string]SubscriptionSpec, len(s.subs))
	if s.cb.LoadSubscriptions != nil {
		specs, err := s.cb.LoadSubscriptions(ctx)
		if err != nil {
			return err
		}
		for _, spec := range specs {
			if spec.TopicFilter != "" {
				desired[spec.TopicFilter] = normalizeSubSpec(spec)
			}
		}
	} else {
		for filter, spec := range s.subs {
			desired[filter] = spec
		}
	}
	stale, needed := subscriptionChanges(s.subs, desired, s.subRetry, reconnect)
	var errs []error
	for _, filter := range stale {
		if ctx.Err() != nil || s.linkEpoch.Load() != epoch || s.closing.Load() {
			return errors.Join(append(errs, ctx.Err())...)
		}
		if err := s.unsubscribe(ctx, filter); err != nil {
			errs = append(errs, fmt.Errorf("unsubscribe %s: %w", filter, err))
		}
	}
	for _, spec := range needed {
		if ctx.Err() != nil || s.linkEpoch.Load() != epoch || s.closing.Load() {
			return errors.Join(append(errs, ctx.Err())...)
		}
		if err := s.subscribeSpec(ctx, spec); err != nil {
			errs = append(errs, fmt.Errorf("subscribe %s: %w", spec.TopicFilter, err))
		}
	}
	return errors.Join(errs...)
}

func subscriptionChanges(current, desired map[string]SubscriptionSpec, retry map[string]bool, reconnect bool) ([]string, []SubscriptionSpec) {
	var stale []string
	var needed []SubscriptionSpec
	for filter := range current {
		if _, ok := desired[filter]; !ok {
			stale = append(stale, filter)
		}
	}
	for filter, spec := range desired {
		if prior, ok := current[filter]; !ok || prior != spec || retry[filter] || reconnect {
			needed = append(needed, spec)
		}
	}
	return stale, needed
}

// Subscribe registers and sends a live MQTT SUBSCRIBE request with basic QoS.
func (s *Session) Subscribe(ctx context.Context, topicFilter string, qos byte) error {
	return s.SubscribeSpec(ctx, SubscriptionSpec{TopicFilter: topicFilter, QoS: qos})
}

// SubscribeSpec registers and sends a live MQTT SUBSCRIBE request with full MQTT 5.0 subscription options.
func (s *Session) SubscribeSpec(ctx context.Context, spec SubscriptionSpec) error {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	return s.subscribeSpec(ctx, spec)
}

func (s *Session) subscribeSpec(ctx context.Context, spec SubscriptionSpec) (err error) {
	if s.closing.Load() {
		return errors.New("连接已关闭")
	}
	spec = normalizeSubSpec(spec)
	s.subs[spec.TopicFilter] = spec
	// Remember that the broker may have applied a request even if its ACK was lost.
	// Retrying later brings the broker back to the desired state.
	defer func() {
		if err != nil {
			s.subRetry[spec.TopicFilter] = true
		} else {
			delete(s.subRetry, spec.TopicFilter)
		}
	}()

	opCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	if s.protocolVersion == "5.0" && s.cm != nil {
		sa, err := s.cm.Subscribe(opCtx, &paho.Subscribe{
			Subscriptions: []paho.SubscribeOptions{{
				Topic:             spec.TopicFilter,
				QoS:               spec.QoS,
				NoLocal:           spec.NoLocal,
				RetainAsPublished: spec.RetainAsPublished,
				RetainHandling:    spec.RetainHandling,
			}},
		})
		if subErr := formatSubackError(sa, err); subErr != nil {
			var rcPtr *int
			var rName, rStr string
			if sa != nil && len(sa.Reasons) > 0 {
				rc := int(sa.Reasons[0])
				rcPtr = &rc
				rName = MQTT5ReasonCodeName(sa.Reasons[0])
				if sa.Properties != nil {
					rStr = strings.TrimSpace(sa.Properties.ReasonString)
				}
			}
			s.emitDiagnostic(DiagnosticEvent{
				Stage:        "subscribe",
				Level:        "error",
				Summary:      fmt.Sprintf("SUBSCRIBE %s failed", spec.TopicFilter),
				Detail:       subErr.Error(),
				ReasonCode:   rcPtr,
				ReasonName:   rName,
				ReasonString: rStr,
			})
			return subErr
		}
		var rcPtr *int
		var rName string
		if sa != nil && len(sa.Reasons) > 0 {
			rc := int(sa.Reasons[0])
			rcPtr = &rc
			rName = MQTT5ReasonCodeName(sa.Reasons[0])
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:      "subscribe",
			Level:      "success",
			Summary:    fmt.Sprintf("SUBSCRIBE %s confirmed", spec.TopicFilter),
			Detail:     fmt.Sprintf("QoS=%d, NoLocal=%t, RetainAsPublished=%t, RetainHandling=%d", spec.QoS, spec.NoLocal, spec.RetainAsPublished, spec.RetainHandling),
			ReasonCode: rcPtr,
			ReasonName: rName,
		})
		return nil
	}
	if s.client != nil {
		token := s.client.Subscribe(spec.TopicFilter, spec.QoS, nil)
		select {
		case <-token.Done():
			granted, err := mqtt311SubackResults(token, spec.TopicFilter)
			if err != nil {
				s.emitDiagnostic(DiagnosticEvent{
					Stage:   "subscribe",
					Level:   "error",
					Summary: fmt.Sprintf("SUBSCRIBE %s failed", spec.TopicFilter),
					Detail:  err.Error(),
				})
				return err
			}
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "subscribe",
				Level:   "success",
				Summary: fmt.Sprintf("SUBSCRIBE %s confirmed (QoS %d)", spec.TopicFilter, granted[spec.TopicFilter]),
			})
			return nil
		case <-opCtx.Done():
			return opCtx.Err()
		}
	}
	return errors.New("MQTT 客户端尚未就绪")
}

// MQTT 3.1.1 rejection is a per-filter result, not a Paho token error.
func mqtt311SubackResults(token mqtt311.Token, filters ...string) (map[string]byte, error) {
	if err := token.Error(); err != nil {
		return nil, err
	}
	ack, ok := token.(interface{ Result() map[string]byte })
	if !ok {
		return nil, errors.New("Broker 未返回 MQTT 3.1.1 订阅确认结果")
	}
	results := ack.Result()
	var failures []error
	for _, filter := range filters {
		code, exists := results[filter]
		switch {
		case !exists:
			failures = append(failures, fmt.Errorf("%q 缺少 SUBACK 结果", filter))
		case code == 0x80:
			failures = append(failures, fmt.Errorf("Broker 拒绝订阅 %q (SUBACK 0x80)", filter))
		case code > 2:
			failures = append(failures, fmt.Errorf("主题 %q 的 SUBACK 返回码无效 (0x%02X)", filter, code))
		}
	}
	return results, errors.Join(failures...)
}

// MQTT5ReasonCodeName maps MQTT 5.0 CONNACK/SUBACK/UNSUBACK/DISCONNECT reason codes to standard descriptions.
func MQTT5ReasonCodeName(code byte) string {
	switch code {
	case 0x00:
		return "Success / Granted QoS 0"
	case 0x01:
		return "Granted QoS 1"
	case 0x02:
		return "Granted QoS 2"
	case 0x04:
		return "Disconnect with Will Message"
	case 0x10:
		return "No matching subscribers"
	case 0x11:
		return "No subscription existed"
	case 0x80:
		return "Unspecified error"
	case 0x81:
		return "Malformed Packet"
	case 0x82:
		return "Protocol Error"
	case 0x83:
		return "Implementation specific error"
	case 0x84:
		return "Unsupported Protocol Version"
	case 0x85:
		return "Client Identifier not valid"
	case 0x86:
		return "Bad User Name or Password"
	case 0x87:
		return "Not authorized"
	case 0x88:
		return "Server unavailable"
	case 0x89:
		return "Server busy"
	case 0x8A:
		return "Banned"
	case 0x8B:
		return "Server shutting down"
	case 0x8C:
		return "Bad authentication method"
	case 0x8D:
		return "Keep Alive timeout"
	case 0x8E:
		return "Session taken over"
	case 0x8F:
		return "Topic Filter invalid"
	case 0x90:
		return "Topic Name invalid"
	case 0x91:
		return "Packet Identifier in use"
	case 0x93:
		return "Receive Maximum exceeded"
	case 0x94:
		return "Topic Alias invalid"
	case 0x95:
		return "Packet too large"
	case 0x96:
		return "Message rate too high"
	case 0x97:
		return "Quota exceeded"
	case 0x98:
		return "Administrative action"
	case 0x99:
		return "Payload format invalid"
	case 0x9A:
		return "Retain not supported"
	case 0x9B:
		return "QoS not supported"
	case 0x9C:
		return "Use another server"
	case 0x9D:
		return "Server moved"
	case 0x9E:
		return "Shared Subscriptions not supported"
	case 0x9F:
		return "Connection rate exceeded"
	case 0xA0:
		return "Maximum connect time"
	case 0xA1:
		return "Subscription Identifiers not supported"
	case 0xA2:
		return "Wildcard Subscriptions not supported"
	default:
		return fmt.Sprintf("Reason Code 0x%02X", code)
	}
}

func formatSubackReasonsSummary(sa *paho.Suback) string {
	if sa == nil || len(sa.Reasons) == 0 {
		return ""
	}
	parts := make([]string, 0, len(sa.Reasons))
	for _, code := range sa.Reasons {
		parts = append(parts, fmt.Sprintf("0x%02X %s", code, MQTT5ReasonCodeName(code)))
	}
	return strings.Join(parts, "; ")
}

func mqtt5SubackReasonName(code byte) string {
	return MQTT5ReasonCodeName(code)
}

func formatSubackError(sa *paho.Suback, err error) error {
	var codes []string
	var reasonText string
	if sa != nil {
		for _, code := range sa.Reasons {
			if code >= 0x80 {
				codes = append(codes, fmt.Sprintf("0x%02X %s", code, mqtt5SubackReasonName(code)))
			}
		}
		if sa.Properties != nil {
			reasonText = strings.TrimSpace(sa.Properties.ReasonString)
		}
	}

	if len(codes) > 0 {
		if reasonText != "" {
			return fmt.Errorf("Broker 拒绝订阅 (%s: %s)", strings.Join(codes, ", "), reasonText)
		}
		return fmt.Errorf("Broker 拒绝订阅 (%s)", strings.Join(codes, ", "))
	}

	if err != nil {
		clean := strings.TrimRight(strings.TrimSpace(err.Error()), ": ")
		if clean == "" {
			clean = "subscription rejected"
		}
		return fmt.Errorf("Broker 拒绝订阅 (%s)", clean)
	}
	return nil
}

// Unsubscribe removes a topic filter and sends an MQTT UNSUBSCRIBE request.
func (s *Session) Unsubscribe(ctx context.Context, topicFilter string) error {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	return s.unsubscribe(ctx, topicFilter)
}

func (s *Session) unsubscribe(ctx context.Context, topicFilter string) (err error) {
	if s.closing.Load() {
		return nil
	}
	// Retain the filter on error so it can still be removed from a resumed session.
	defer func() {
		if err == nil {
			delete(s.subs, topicFilter)
			delete(s.subRetry, topicFilter)
		}
	}()

	opCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	if s.protocolVersion == "5.0" && s.cm != nil {
		ua, err := s.cm.Unsubscribe(opCtx, &paho.Unsubscribe{Topics: []string{topicFilter}})
		if err != nil {
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "unsubscribe",
				Level:   "error",
				Summary: fmt.Sprintf("UNSUBSCRIBE %s failed", topicFilter),
				Detail:  err.Error(),
			})
			return err
		}
		var rcPtr *int
		var rName string
		if ua != nil && len(ua.Reasons) > 0 {
			rc := int(ua.Reasons[0])
			rcPtr = &rc
			rName = MQTT5ReasonCodeName(ua.Reasons[0])
		}
		s.emitDiagnostic(DiagnosticEvent{
			Stage:      "unsubscribe",
			Level:      "info",
			Summary:    fmt.Sprintf("UNSUBSCRIBE %s confirmed", topicFilter),
			ReasonCode: rcPtr,
			ReasonName: rName,
		})
		return nil
	}
	if s.client != nil {
		token := s.client.Unsubscribe(topicFilter)
		select {
		case <-token.Done():
			if err := token.Error(); err != nil {
				return err
			}
			s.emitDiagnostic(DiagnosticEvent{
				Stage:   "unsubscribe",
				Level:   "info",
				Summary: fmt.Sprintf("UNSUBSCRIBE %s confirmed", topicFilter),
			})
			return nil
		case <-opCtx.Done():
			return opCtx.Err()
		}
	}
	return nil
}

// Publish sends an MQTT PUBLISH packet to the connected broker.
func (s *Session) Publish(ctx context.Context, topic string, payload []byte, qos byte, retained bool) error {
	return s.PublishWithProperties(ctx, topic, payload, qos, retained, nil)
}

// PublishWithProperties sends an MQTT PUBLISH packet with optional MQTT 5.0 properties.
func (s *Session) PublishWithProperties(
	ctx context.Context,
	topic string,
	payload []byte,
	qos byte,
	retained bool,
	props *MessageProperties,
) error {
	if s.closing.Load() {
		return errors.New("连接已关闭")
	}
	opCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	if s.protocolVersion == "5.0" && s.cm != nil {
		response, err := s.cm.Publish(opCtx, &paho.Publish{
			Topic:      topic,
			Payload:    payload,
			QoS:        qos,
			Retain:     retained,
			Properties: toPahoPublishProperties(props),
		})
		return publishResponseError(response, err)
	}
	if s.client != nil {
		token := s.client.Publish(topic, qos, retained, payload)
		select {
		case <-token.Done():
			return token.Error()
		case <-opCtx.Done():
			return opCtx.Err()
		}
	}
	return errors.New("MQTT 客户端尚未就绪")
}

// Paho can return a negative QoS 2 PUBREC or PUBCOMP with a nil Go error.
func publishResponseError(response *paho.PublishResponse, err error) error {
	if response != nil && response.ReasonCode >= 0x80 {
		detail := fmt.Sprintf("Broker 拒绝发布 (0x%02X %s)", response.ReasonCode, MQTT5ReasonCodeName(response.ReasonCode))
		if response.Properties != nil {
			if reason := strings.TrimSpace(response.Properties.ReasonString); reason != "" {
				detail += ": " + reason
			}
		}
		return errors.New(detail)
	}
	return err
}

func extractPahoPublishProperties(pp *paho.PublishProperties) *MessageProperties {
	if pp == nil {
		return nil
	}
	out := &MessageProperties{
		ContentType:     strings.TrimSpace(pp.ContentType),
		ResponseTopic:   strings.TrimSpace(pp.ResponseTopic),
		CorrelationData: string(pp.CorrelationData),
	}
	if pp.PayloadFormat != nil {
		v := *pp.PayloadFormat
		out.PayloadFormatIndicator = &v
	}
	if pp.MessageExpiry != nil {
		v := *pp.MessageExpiry
		out.MessageExpiryInterval = &v
	}
	if pp.TopicAlias != nil && *pp.TopicAlias > 0 {
		v := *pp.TopicAlias
		out.TopicAlias = &v
	}
	if len(pp.User) > 0 {
		userProps := make([]UserProperty, 0, len(pp.User))
		for _, item := range pp.User {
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
	if out.IsEmpty() {
		return nil
	}
	return out
}

func toPahoPublishProperties(mp *MessageProperties) *paho.PublishProperties {
	if mp == nil || mp.IsEmpty() {
		return nil
	}
	out := &paho.PublishProperties{}
	hasAny := false

	if mp.PayloadFormatIndicator != nil && (*mp.PayloadFormatIndicator == 0 || *mp.PayloadFormatIndicator == 1) {
		v := *mp.PayloadFormatIndicator
		out.PayloadFormat = &v
		hasAny = true
	}
	if ct := strings.TrimSpace(mp.ContentType); ct != "" {
		out.ContentType = ct
		hasAny = true
	}
	if mp.MessageExpiryInterval != nil {
		v := *mp.MessageExpiryInterval
		out.MessageExpiry = &v
		hasAny = true
	}
	if rt := strings.TrimSpace(mp.ResponseTopic); rt != "" {
		out.ResponseTopic = rt
		hasAny = true
	}
	if mp.CorrelationData != "" {
		out.CorrelationData = []byte(mp.CorrelationData)
		hasAny = true
	}
	if mp.TopicAlias != nil && *mp.TopicAlias > 0 {
		v := *mp.TopicAlias
		out.TopicAlias = &v
		hasAny = true
	}
	if len(mp.UserProperties) > 0 {
		for _, item := range mp.UserProperties {
			key := strings.TrimSpace(item.Key)
			if key == "" {
				continue
			}
			out.User.Add(key, item.Value)
			hasAny = true
		}
	}
	if !hasAny {
		return nil
	}
	return out
}

// Close disconnects the live MQTT client and releases resources.
func (s *Session) Close(ctx context.Context) error {
	if !s.closing.CompareAndSwap(false, true) {
		return nil
	}
	s.emitDiagnostic(DiagnosticEvent{
		Stage:   "disconnect",
		Level:   "info",
		Summary: "Client initiated disconnect",
	})
	s.cancel()

	if s.cm != nil {
		discCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		err := s.cm.Disconnect(discCtx)
		cancel()
		return err
	}
	if s.client != nil {
		s.client.Disconnect(150)
	}
	return nil
}
