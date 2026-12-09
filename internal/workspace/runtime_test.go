package workspace

import (
	"context"
	"fmt"
	"net"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/eclipse/paho.golang/packets"

	"mqtt-pilot/internal/mqttclient"
	"mqtt-pilot/internal/storage"
)

func TestRuntimeMessagesAndPauseState(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "runtime.sqlite3")
	db, err := storage.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	connSvc := NewConnections(db)
	conn, err := connSvc.SaveConnection(ctx, Connection{
		Name:            "Test",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	var received []Message
	rt := NewMQTT(db, func(msg Message) {
		received = append(received, msg)
	}, nil)

	if _, err := rt.Publish(ctx, PublishRequest{
		ConnectionID: conn.ID,
		Topic:        "devices/1/cmd",
		Payload:      "hello",
		QoS:          0,
	}); err == nil {
		t.Fatal("expected Publish to fail while disconnected")
	}

	// Simulate an active generation and incoming delivery.
	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.mu.Unlock()

	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "sensors/a/temp",
		Payload:     []byte(`{"temp":25}`),
		QoS:         1,
		Retained:    true,
		TimestampMs: time.Now().UnixMilli(),
	})
	if len(received) != 1 || received[0].ID == 0 || received[0].Topic != "sensors/a/temp" {
		t.Fatalf("unexpected received messages: %+v", received)
	}

	rt.SetReceivePaused(ctx, conn.ID, true)
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "sensors/a/temp",
		Payload:     []byte(`{"temp":26}`),
		QoS:         0,
		TimestampMs: time.Now().UnixMilli(),
	})
	if len(received) != 1 {
		t.Fatalf("expected paused connection to ignore incoming message, got %d", len(received))
	}

	rt.SetReceivePaused(ctx, conn.ID, false)
	list, err := rt.ListMessages(ctx, conn.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].Payload != `{"temp":25}` || !list[0].Retained {
		t.Fatalf("unexpected persisted messages: %+v", list)
	}

	if err := rt.ClearMessages(ctx, conn.ID); err != nil {
		t.Fatal(err)
	}
	list, err = rt.ListMessages(ctx, conn.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 {
		t.Fatalf("expected cleared messages, got %+v", list)
	}
}

func TestClearMessagesByTopicFilters(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "scoped-clear.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	conn, err := NewConnections(db).SaveConnection(ctx, Connection{
		Name:            "Scoped",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	rt := NewMQTT(db, nil, nil)
	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.mu.Unlock()

	now := time.Now().UnixMilli()
	topics := []string{
		"sensors/a/temp",
		"sensors/b/temp",
		"sensors/a/humidity",
		"alerts/critical/node1",
		"$SYS/broker/clients/connected",
	}
	for i, topic := range topics {
		rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
			Topic:       topic,
			Payload:     []byte("ok"),
			TimestampMs: now + int64(i),
		})
	}

	if err := rt.ClearMessagesByTopicFilters(ctx, conn.ID, []string{"sensors/+/temp", "$share/ops/alerts/#"}); err != nil {
		t.Fatal(err)
	}

	remaining, err := rt.ListMessages(ctx, conn.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 2 {
		t.Fatalf("expected 2 remaining messages, got %d: %+v", len(remaining), remaining)
	}
	if remaining[0].Topic != "$SYS/broker/clients/connected" || remaining[1].Topic != "sensors/a/humidity" {
		t.Fatalf("unexpected remaining topics: %+v", remaining)
	}
}

func TestSysMonitorMessageRoutingAndStatus(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "sys-monitor.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	conn, err := NewConnections(db).SaveConnection(ctx, Connection{
		Name:            "Broker",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	var normalMsgs []Message
	var sysMsgs []Message
	rt := NewMQTTWithSys(db, func(msg Message) {
		normalMsgs = append(normalMsgs, msg)
	}, func(msg Message) {
		sysMsgs = append(sysMsgs, msg)
	}, nil)

	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.sysMonitored[conn.ID] = true
	rt.mu.Unlock()

	if !rt.SysMonitorStatus(ctx, conn.ID) {
		t.Fatal("expected SysMonitorStatus to report true")
	}

	// 1. Without an explicit saved $SYS subscription, $SYS telemetry goes only to onSysMessage.
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "$SYS/broker/version",
		Payload:     []byte("mosquitto version 2.0.18"),
		Retained:    true,
		TimestampMs: time.Now().UnixMilli(),
	})
	if len(sysMsgs) != 1 || sysMsgs[0].Topic != "$SYS/broker/version" {
		t.Fatalf("expected sys message callback to receive $SYS topic, got %+v", sysMsgs)
	}
	if len(normalMsgs) != 0 {
		t.Fatalf("expected normal stream to skip transient $SYS telemetry, got %+v", normalMsgs)
	}
	persisted, err := rt.ListMessages(ctx, conn.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(persisted) != 0 {
		t.Fatalf("expected SQLite messages to stay clean without explicit $SYS subscription, got %+v", persisted)
	}

	// 2. Even while message receiving is paused, onSysMessage still updates Broker health.
	rt.SetReceivePaused(ctx, conn.ID, true)
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "$SYS/broker/clients/connected",
		Payload:     []byte("12"),
		TimestampMs: time.Now().UnixMilli(),
	})
	if len(sysMsgs) != 2 {
		t.Fatalf("expected sys message even while paused, got %d", len(sysMsgs))
	}
	rt.SetReceivePaused(ctx, conn.ID, false)

	// 3. With an explicit enabled $SYS/# subscription in SQLite, both callbacks and storage receive it.
	if _, err := NewSubscriptions(db).SaveSubscription(ctx, Subscription{
		ConnectionID: conn.ID,
		TopicFilter:  "$SYS/#",
		QoS:          0,
		Enabled:      true,
	}); err != nil {
		t.Fatal(err)
	}
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "$SYS/broker/clients/connected",
		Payload:     []byte("14"),
		TimestampMs: time.Now().UnixMilli(),
	})
	if len(sysMsgs) != 3 || len(normalMsgs) != 1 {
		t.Fatalf("expected sysMsgs=3 and normalMsgs=1, got sys=%d normal=%d", len(sysMsgs), len(normalMsgs))
	}
	persisted, err = rt.ListMessages(ctx, conn.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(persisted) != 1 || persisted[0].Payload != "14" {
		t.Fatalf("expected persisted $SYS message with explicit subscription, got %+v", persisted)
	}

	// 4. Disconnect clears active $SYS monitor status.
	if err := rt.Disconnect(ctx, conn.ID); err != nil {
		t.Fatal(err)
	}
	if rt.SysMonitorStatus(ctx, conn.ID) {
		t.Fatal("expected Disconnect to clear SysMonitorStatus")
	}
}

func TestMessageMqtt5PropertiesPersistence(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "props.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	conn, err := NewConnections(db).SaveConnection(ctx, Connection{
		Name:            "MQTT5 Props",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	var emitted []Message
	rt := NewMQTT(db, func(msg Message) {
		emitted = append(emitted, msg)
	}, nil)

	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.mu.Unlock()

	expiry := uint32(90)
	alias := uint16(12)
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "rpc/devices/1/request",
		Payload:     []byte(`{"cmd":"status"}`),
		QoS:         1,
		Retained:    false,
		TimestampMs: time.Now().UnixMilli(),
		Properties: &mqttclient.MessageProperties{
			MessageExpiryInterval: &expiry,
			ResponseTopic:         "rpc/devices/1/response",
			CorrelationData:       "corr-001",
			TopicAlias:            &alias,
			UserProperties: []mqttclient.UserProperty{
				{Key: "env", Value: "prod"},
				{Key: "trace", Value: "xyz"},
			},
		},
	})

	if len(emitted) != 1 || emitted[0].Properties == nil {
		t.Fatalf("expected emitted message with properties, got %+v", emitted)
	}
	if emitted[0].Properties.ResponseTopic != "rpc/devices/1/response" ||
		emitted[0].Properties.CorrelationData != "corr-001" ||
		emitted[0].Properties.MessageExpiryInterval == nil || *emitted[0].Properties.MessageExpiryInterval != 90 ||
		emitted[0].Properties.TopicAlias == nil || *emitted[0].Properties.TopicAlias != 12 ||
		len(emitted[0].Properties.UserProperties) != 2 {
		t.Fatalf("unexpected emitted MQTT5 properties: %+v", emitted[0].Properties)
	}

	listed, err := rt.ListMessages(ctx, conn.ID, 20)
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 || listed[0].Properties == nil {
		t.Fatalf("expected persisted message with properties, got %+v", listed)
	}
	p := listed[0].Properties
	if p.ResponseTopic != "rpc/devices/1/response" || p.CorrelationData != "corr-001" ||
		p.MessageExpiryInterval == nil || *p.MessageExpiryInterval != 90 ||
		p.TopicAlias == nil || *p.TopicAlias != 12 ||
		len(p.UserProperties) != 2 || p.UserProperties[0].Key != "env" || p.UserProperties[0].Value != "prod" {
		t.Fatalf("unexpected persisted MQTT5 properties: %+v", p)
	}
}

func TestBinaryPayloadLosslessRoundTrip(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "binary.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	conn, err := NewConnections(db).SaveConnection(ctx, Connection{
		Name:            "Binary Codec",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ProtocolVersion: "5.0",
	})
	if err != nil {
		t.Fatal(err)
	}

	var emitted []Message
	rt := NewMQTT(db, func(msg Message) {
		emitted = append(emitted, msg)
	}, nil)

	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.mu.Unlock()

	rawBinary := []byte{0x08, 0x96, 0x01, 0x80, 0xff, 0x00, 0xfe}
	expectedB64 := "CJYBgP8A/g=="

	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "sensors/telemetry/bin",
		Payload:     rawBinary,
		QoS:         1,
		Retained:    false,
		TimestampMs: time.Now().UnixMilli(),
	})

	if len(emitted) != 1 {
		t.Fatalf("expected 1 emitted message, got %d", len(emitted))
	}
	if emitted[0].PayloadBase64 != expectedB64 {
		t.Fatalf("expected emitted PayloadBase64 %q, got %q", expectedB64, emitted[0].PayloadBase64)
	}

	listed, err := rt.ListMessages(ctx, conn.ID, 20)
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 {
		t.Fatalf("expected 1 listed message, got %d", len(listed))
	}
	if listed[0].PayloadBase64 != expectedB64 {
		t.Fatalf("expected persisted PayloadBase64 %q, got %q", expectedB64, listed[0].PayloadBase64)
	}

	if _, err := rt.Publish(ctx, PublishRequest{
		ConnectionID:  conn.ID,
		Topic:         "sensors/telemetry/bin",
		PayloadBase64: "%%%not-valid-base64%%%",
		QoS:           0,
	}); err == nil {
		t.Fatal("expected invalid PayloadBase64 to return an error")
	}
}

func TestMigration00012RoundTripAndDiagnostics(t *testing.T) {
	ctx := t.Context()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "m0012.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	connSvc := NewConnections(db)
	conn, err := connSvc.SaveConnection(ctx, Connection{
		Name:                  "GW Auth + MQTT5",
		BrokerURL:             "wss://gw.example.com/mqtt",
		Port:                  8443,
		ProtocolVersion:       "5.0",
		TLSInsecureSkipVerify: true,
		ReceiveMaximum:        64,
		ConnectUserProperties: []UserProperty{
			{Key: "env", Value: "staging"},
			{Key: " ", Value: "skip"},
		},
		WSHeaders: []UserProperty{
			{Key: "Authorization", Value: "Bearer secret"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !conn.TLSInsecureSkipVerify || conn.ReceiveMaximum != 64 ||
		len(conn.ConnectUserProperties) != 1 || conn.ConnectUserProperties[0].Key != "env" ||
		len(conn.WSHeaders) != 1 || conn.WSHeaders[0].Key != "Authorization" {
		t.Fatalf("unexpected saved connection MQTT5/TLS/WS fields: %+v", conn)
	}

	subSvc := NewSubscriptions(db)
	sub, err := subSvc.SaveSubscription(ctx, Subscription{
		ConnectionID:      conn.ID,
		TopicFilter:       "devices/+/telemetry",
		QoS:               1,
		NoLocal:           true,
		RetainAsPublished: true,
		RetainHandling:    2,
		Enabled:           true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !sub.NoLocal || !sub.RetainAsPublished || sub.RetainHandling != 2 {
		t.Fatalf("unexpected saved subscription MQTT5 flags: %+v", sub)
	}

	var diagStream []ConnectionDiagEvent
	rt := NewMQTTWithHandlers(db, nil, nil, nil, func(ev ConnectionDiagEvent) {
		diagStream = append(diagStream, ev)
	})
	rt.mu.Lock()
	rt.sessions[conn.ID] = &managedSession{gen: 1, status: "connected"}
	rt.mu.Unlock()

	pfi := byte(1)
	rt.handleIncomingMessage(conn.ID, 1, mqttclient.IncomingMessage{
		Topic:       "devices/node1/telemetry",
		Payload:     []byte(`{"ok":true}`),
		QoS:         1,
		TimestampMs: time.Now().UnixMilli(),
		Properties: &mqttclient.MessageProperties{
			PayloadFormatIndicator: &pfi,
			ContentType:            "application/json",
		},
	})
	msgs, err := rt.ListMessages(ctx, conn.ID, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 1 || msgs[0].Properties == nil ||
		msgs[0].Properties.ContentType != "application/json" ||
		msgs[0].Properties.PayloadFormatIndicator == nil ||
		*msgs[0].Properties.PayloadFormatIndicator != 1 {
		t.Fatalf("unexpected persisted ContentType/PayloadFormatIndicator: %+v", msgs)
	}

	code := 0
	for i := range maxDiagEventsPerConn + 5 {
		rt.recordDiagnostic(conn.ID, mqttclient.DiagnosticEvent{
			Stage:      "connack",
			Level:      "success",
			Summary:    "CONNACK received",
			ReasonCode: &code,
			ReasonName: mqttclient.MQTT5ReasonCodeName(byte(code)),
			Detail:     string(rune('A' + (i % 26))),
		})
	}
	if len(diagStream) != maxDiagEventsPerConn+5 {
		t.Fatalf("expected %d streamed diag events, got %d", maxDiagEventsPerConn+5, len(diagStream))
	}
	listed, err := rt.ListDiagnostics(ctx, conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != maxDiagEventsPerConn {
		t.Fatalf("expected ring buffer cap %d, got %d", maxDiagEventsPerConn, len(listed))
	}
	if listed[0].ID != 6 {
		t.Fatalf("expected oldest trimmed ID=6, got %d", listed[0].ID)
	}
	if err := rt.ClearDiagnostics(ctx, conn.ID); err != nil {
		t.Fatal(err)
	}
	afterClear, err := rt.ListDiagnostics(ctx, conn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterClear) != 0 {
		t.Fatalf("expected empty diagnostics after ClearDiagnostics, got %d", len(afterClear))
	}
}

// This broker fixture models an existing, resumed session by keeping its
// topic filters across socket connections.
func TestReconnectReconcilesSavedSubscriptions(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "reconnect.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	states := make(chan string, 8)
	rt := NewMQTT(db, nil, func(ev ConnectionStateEvent) { states <- ev.Status })
	defer rt.CloseAll()
	profile, err := NewConnections(db).SaveConnection(ctx, Connection{
		Name: "Reconnect", BrokerURL: "mqtt://" + listener.Addr().String(),
		ClientID: "reconnect-test", ProtocolVersion: "5.0",
		AutoReconnect: true, ReconnectPeriod: 1, SessionExpiryInterval: 300,
	})
	if err != nil {
		t.Fatal(err)
	}
	subSvc := NewSubscriptions(db)
	subSvc.SetRuntime(rt)
	old, err := subSvc.SaveSubscription(ctx, Subscription{
		ConnectionID: profile.ID, TopicFilter: "test/old", Enabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	dropped := make(chan struct{})
	editsSaved := make(chan struct{})
	brokerFilters := make(chan map[string]byte, 1)
	brokerErr := make(chan error, 1)
	go func() {
		brokerErr <- serveReconnectTestBroker(ctx, listener, dropped, editsSaved, brokerFilters)
	}()
	if err := rt.Connect(ctx, profile.ID); err != nil {
		t.Fatal(err)
	}
	// Drain initial status before dropping the socket.
	for i, want := range []string{"connecting", "connected"} {
		select {
		case got := <-states:
			if got != want {
				t.Fatalf("initial state %d = %s, want %s", i, got, want)
			}
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	close(dropped)
	select {
	case state := <-states:
		if state != "connecting" {
			t.Fatalf("lost connection state = %s", state)
		}
	case err := <-brokerErr:
		t.Fatalf("broker: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if _, err := subSvc.SetSubscriptionEnabled(ctx, profile.ID, old.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := subSvc.SaveSubscription(ctx, Subscription{
		ConnectionID: profile.ID, TopicFilter: "test/new", QoS: 1, Enabled: true,
	}); err != nil {
		t.Fatal(err)
	}
	close(editsSaved)

	select {
	case filters := <-brokerFilters:
		if !reflect.DeepEqual(filters, map[string]byte{"test/new": 1}) {
			t.Fatalf("broker retained incorrect filters: %v", filters)
		}
	case err := <-brokerErr:
		t.Fatalf("broker: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}

func serveReconnectTestBroker(ctx context.Context, listener net.Listener, drop, resume <-chan struct{}, result chan<- map[string]byte) error {
	filters := make(map[string]byte)
	for attempt := 0; attempt < 2; attempt++ {
		err := func() error {
			conn, err := listener.Accept()
			if err != nil {
				return err
			}
			defer conn.Close()
			deadline, _ := ctx.Deadline()
			if err := conn.SetDeadline(deadline); err != nil {
				return err
			}
			if attempt > 0 {
				select {
				case <-resume:
				case <-ctx.Done():
					return ctx.Err()
				}
			}
			cp, err := packets.ReadPacket(conn)
			if err != nil {
				return err
			}
			if cp.Type != packets.CONNECT {
				return fmt.Errorf("expected CONNECT, got %d", cp.Type)
			}
			if _, err := (&packets.Connack{SessionPresent: attempt == 1, Properties: &packets.Properties{}}).WriteTo(conn); err != nil {
				return err
			}
			for {
				cp, err := packets.ReadPacket(conn)
				if err != nil {
					return err
				}
				switch pkt := cp.Content.(type) {
				case *packets.Subscribe:
					reasons := make([]byte, 0, len(pkt.Subscriptions))
					for _, opt := range pkt.Subscriptions {
						filters[opt.Topic] = opt.QoS
						reasons = append(reasons, opt.QoS)
					}
					_, err = (&packets.Suback{PacketID: pkt.PacketID, Reasons: reasons, Properties: &packets.Properties{}}).WriteTo(conn)
				case *packets.Unsubscribe:
					for _, filter := range pkt.Topics {
						delete(filters, filter)
					}
					_, err = (&packets.Unsuback{PacketID: pkt.PacketID, Reasons: make([]byte, len(pkt.Topics)), Properties: &packets.Properties{}}).WriteTo(conn)
				default:
					return fmt.Errorf("unexpected packet: %T", pkt)
				}
				if err != nil {
					return err
				}
				if attempt == 0 {
					select {
					case <-drop:
						return nil
					case <-ctx.Done():
						return ctx.Err()
					}
				}
				if len(filters) == 1 && filters["test/new"] == 1 {
					result <- filters
					<-ctx.Done()
					return nil
				}
			}
		}()
		if err != nil {
			return err
		}
	}
	return nil
}
