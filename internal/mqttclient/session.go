package mqttclient

import (
	"context"
	"errors"
	"fmt"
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
	MessageExpiryInterval *uint32        `json:"messageExpiryInterval,omitempty"`
	ResponseTopic         string         `json:"responseTopic,omitempty"`
	CorrelationData       string         `json:"correlationData,omitempty"`
	TopicAlias            *uint16        `json:"topicAlias,omitempty"`
	UserProperties        []UserProperty `json:"userProperties,omitempty"`
}

// IsEmpty reports whether any MQTT 5.0 extended property is populated.
func (p *MessageProperties) IsEmpty() bool {
	if p == nil {
		return true
	}
	return p.MessageExpiryInterval == nil &&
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

// SubscriptionSpec pairs a topic filter with its requested QoS.
type SubscriptionSpec struct {
	TopicFilter string
	QoS         byte
}

// SessionCallbacks delivers asynchronous transport lifecycle and message events.
type SessionCallbacks struct {
	OnConnected    func()
	OnDisconnected func(err error)
	OnMessage      func(msg IncomingMessage)
}

// Session manages one live MQTT 5.0 or 3.1.1 client connection.
type Session struct {
	protocolVersion string
	ctx             context.Context
	cancel          context.CancelFunc

	mu   sync.Mutex
	subs map[string]byte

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
		subs:            make(map[string]byte, len(initialSubs)),
		cb:              cb,
	}
	for _, sub := range initialSubs {
		if sub.TopicFilter != "" {
			s.subs[sub.TopicFilter] = sub.QoS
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

func (s *Session) subsSnapshot() []paho.SubscribeOptions {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]paho.SubscribeOptions, 0, len(s.subs))
	for filter, qos := range s.subs {
		out = append(out, paho.SubscribeOptions{Topic: filter, QoS: qos})
	}
	return out
}

func (s *Session) subsMapSnapshot() map[string]byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]byte, len(s.subs))
	for filter, qos := range s.subs {
		out[filter] = qos
	}
	return out
}

func (s *Session) startMQTT5(connectCtx context.Context, opts Options) error {
	cfg, err := opts.MQTT5()
	if err != nil {
		return err
	}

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

	cfg.OnConnectionUp = func(cm *autopaho.ConnectionManager, _ *paho.Connack) {
		if !s.initialConnectDone.Load() || s.closing.Load() {
			return
		}
		go func() {
			subs := s.subsSnapshot()
			if len(subs) > 0 {
				subCtx, cancel := context.WithTimeout(s.ctx, 10*time.Second)
				_, _ = cm.Subscribe(subCtx, &paho.Subscribe{Subscriptions: subs})
				cancel()
			}
			if s.cb.OnConnected != nil && !s.closing.Load() {
				s.cb.OnConnected()
			}
		}()
	}

	cfg.OnConnectionDown = func() bool {
		if s.closing.Load() {
			return false
		}
		if s.initialConnectDone.Load() && s.cb.OnDisconnected != nil {
			s.cb.OnDisconnected(nil)
		}
		return opts.AutoReconnect
	}

	cfg.OnConnectError = func(connectErr error) {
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
		_, subErr := cm.Subscribe(subCtx, &paho.Subscribe{Subscriptions: subs})
		subCancel()
		if subErr != nil {
			_ = s.Close(context.Background())
			return fmt.Errorf("订阅初始主题失败: %w", subErr)
		}
	}

	s.initialConnectDone.Store(true)
	return nil
}

func (s *Session) startMQTT311(connectCtx context.Context, opts Options) error {
	clientOpts, err := opts.MQTT311()
	if err != nil {
		return err
	}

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
		if !s.initialConnectDone.Load() || s.closing.Load() {
			return
		}
		go func() {
			subs := s.subsMapSnapshot()
			if len(subs) > 0 {
				token := c.SubscribeMultiple(subs, nil)
				token.WaitTimeout(10 * time.Second)
			}
			if s.cb.OnConnected != nil && !s.closing.Load() {
				s.cb.OnConnected()
			}
		}()
	})

	clientOpts.SetConnectionLostHandler(func(_ mqtt311.Client, lostErr error) {
		if s.closing.Load() {
			return
		}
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
			_ = s.Close(context.Background())
			return fmt.Errorf("连接 Broker 失败: %w", err)
		}
	case <-waitCtx.Done():
		_ = s.Close(context.Background())
		return fmt.Errorf("连接超时: %w", waitCtx.Err())
	}

	if subs := s.subsMapSnapshot(); len(subs) > 0 {
		subToken := client.SubscribeMultiple(subs, nil)
		select {
		case <-subToken.Done():
			if err := subToken.Error(); err != nil {
				_ = s.Close(context.Background())
				return fmt.Errorf("订阅初始主题失败: %w", err)
			}
		case <-waitCtx.Done():
			_ = s.Close(context.Background())
			return fmt.Errorf("订阅初始主题超时: %w", waitCtx.Err())
		}
	}

	s.initialConnectDone.Store(true)
	return nil
}

// Subscribe registers and sends a live MQTT SUBSCRIBE request.
func (s *Session) Subscribe(ctx context.Context, topicFilter string, qos byte) error {
	if s.closing.Load() {
		return errors.New("连接已关闭")
	}
	s.mu.Lock()
	prevQoS, existed := s.subs[topicFilter]
	s.subs[topicFilter] = qos
	s.mu.Unlock()

	rollback := func() {
		s.mu.Lock()
		if existed {
			s.subs[topicFilter] = prevQoS
		} else {
			delete(s.subs, topicFilter)
		}
		s.mu.Unlock()
	}

	opCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	if s.protocolVersion == "5.0" && s.cm != nil {
		sa, err := s.cm.Subscribe(opCtx, &paho.Subscribe{
			Subscriptions: []paho.SubscribeOptions{{Topic: topicFilter, QoS: qos}},
		})
		if subErr := formatSubackError(sa, err); subErr != nil {
			rollback()
			return subErr
		}
		return nil
	}
	if s.client != nil {
		token := s.client.Subscribe(topicFilter, qos, nil)
		select {
		case <-token.Done():
			if err := token.Error(); err != nil {
				rollback()
				return err
			}
			return nil
		case <-opCtx.Done():
			rollback()
			return opCtx.Err()
		}
	}
	rollback()
	return errors.New("MQTT 客户端尚未就绪")
}

func mqtt5SubackReasonName(code byte) string {
	switch code {
	case 0x80:
		return "Unspecified error"
	case 0x83:
		return "Implementation specific error"
	case 0x87:
		return "Not authorized"
	case 0x8F:
		return "Topic Filter invalid"
	case 0x91:
		return "Packet Identifier in use"
	case 0x97:
		return "Quota exceeded"
	case 0x9E:
		return "Shared Subscriptions not supported"
	case 0xA1:
		return "Subscription Identifiers not supported"
	case 0xA2:
		return "Wildcard Subscriptions not supported"
	default:
		return "Subscription rejected"
	}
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
	if s.closing.Load() {
		return nil
	}
	s.mu.Lock()
	delete(s.subs, topicFilter)
	s.mu.Unlock()

	opCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	if s.protocolVersion == "5.0" && s.cm != nil {
		_, err := s.cm.Unsubscribe(opCtx, &paho.Unsubscribe{Topics: []string{topicFilter}})
		return err
	}
	if s.client != nil {
		token := s.client.Unsubscribe(topicFilter)
		select {
		case <-token.Done():
			return token.Error()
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
		_, err := s.cm.Publish(opCtx, &paho.Publish{
			Topic:      topic,
			Payload:    payload,
			QoS:        qos,
			Retain:     retained,
			Properties: toPahoPublishProperties(props),
		})
		return err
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

func extractPahoPublishProperties(pp *paho.PublishProperties) *MessageProperties {
	if pp == nil {
		return nil
	}
	out := &MessageProperties{
		ResponseTopic:   strings.TrimSpace(pp.ResponseTopic),
		CorrelationData: string(pp.CorrelationData),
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
