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
