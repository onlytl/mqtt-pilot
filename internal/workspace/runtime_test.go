package workspace

import (
	"path/filepath"
	"testing"
	"time"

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
