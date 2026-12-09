package workspace

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"mqtt-pilot/internal/mqttclient"
	"mqtt-pilot/internal/storage"
)

type recordedSimPub struct {
	clientID string
	topic    string
	payload  string
	qos      byte
	retained bool
}

type mockSimClient struct {
	clientID  string
	failPub   bool
	closed    atomic.Bool
	onPublish func(rec recordedSimPub)
}

func (m *mockSimClient) Publish(_ context.Context, topic string, payload []byte, qos byte, retained bool) error {
	if m.failPub {
		return errors.New("publish error")
	}
	if m.onPublish != nil {
		m.onPublish(recordedSimPub{
			clientID: m.clientID,
			topic:    topic,
			payload:  string(payload),
			qos:      qos,
			retained: retained,
		})
	}
	return nil
}

func (m *mockSimClient) Close(_ context.Context) error {
	m.closed.Store(true)
	return nil
}

func openSimulatorTestDB(t *testing.T) (*sql.DB, int64, func()) {
	t.Helper()
	ctx := context.Background()
	db, err := storage.Open(ctx, filepath.Join(t.TempDir(), "sim-test.sqlite3"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}

	conns := NewConnections(db)
	saved, err := conns.SaveConnection(ctx, Connection{
		Name:            "Local Mock",
		BrokerURL:       "mqtt://127.0.0.1",
		Port:            1883,
		ClientID:        "pilot-main",
		ProtocolVersion: "5.0",
		AuthType:        "none",
		KeepAlive:       30,
		ConnectTimeout:  5,
		AutoReconnect:   false,
		ReconnectPeriod: 5,
		CleanStart:      true,
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("save connection: %v", err)
	}

	return db, saved.ID, func() { _ = db.Close() }
}

func TestRenderSimulatorTemplate(t *testing.T) {
	now := time.Unix(1700000000, 123000000)
	out := renderSimulatorTemplate(
		`{"id":"{{deviceId}}","idx":{{deviceIndex}},"seq":{{seq}},"ts":{{timestamp}},"ms":{{timestampMs}},"iso":"{{isoTime}}","u":"{{uuid}}","ri":{{randomInt(10,12)}},"rf":{{randomFloat(1.5,1.5,2)}}}`,
		"sim-dev-003",
		3,
		7,
		now,
	)

	if !strings.Contains(out, `"id":"sim-dev-003"`) {
		t.Fatalf("expected deviceId expansion, got %s", out)
	}
	if !strings.Contains(out, `"idx":3,"seq":7,"ts":1700000000,"ms":1700000000123`) {
		t.Fatalf("expected numeric/timestamp expansions, got %s", out)
	}
	if !strings.Contains(out, `"rf":1.50`) {
		t.Fatalf("expected deterministic float, got %s", out)
	}
	if strings.Contains(out, "{{") {
		t.Fatalf("expected all placeholders resolved, got %s", out)
	}
}

func TestSimulatorFiniteConcurrentRun(t *testing.T) {
	db, connID, cleanup := openSimulatorTestDB(t)
	defer cleanup()

	ctx := context.Background()
	var statusesMu sync.Mutex
	var statuses []SimulatorStatus
	sim := NewSimulator(db, func(st SimulatorStatus) {
		statusesMu.Lock()
		statuses = append(statuses, st)
		statusesMu.Unlock()
	})
	defer sim.CloseAll()

	var pubMu sync.Mutex
	var pubs []recordedSimPub
	var clients []*mockSimClient
	sim.dial = func(_ context.Context, _ string, opts mqttclient.Options) (simClient, error) {
		c := &mockSimClient{
			clientID: opts.ClientID,
			onPublish: func(rec recordedSimPub) {
				pubMu.Lock()
				pubs = append(pubs, rec)
				pubMu.Unlock()
			},
		}
		pubMu.Lock()
		clients = append(clients, c)
		pubMu.Unlock()
		return c, nil
	}

	_, err := sim.Start(ctx, SimulatorConfig{
		ConnectionID:      connID,
		DeviceCount:       5,
		ClientIDPrefix:    "edge-",
		TopicTemplate:     "sensors/{{deviceId}}/telemetry",
		PayloadTemplate:   `{"seq":{{seq}},"idx":{{deviceIndex}}}`,
		QoS:               1,
		Retained:          false,
		IntervalMs:        100,
		MessagesPerDevice: 2,
		RampUpMs:          0,
	})
	if err != nil {
		t.Fatalf("start simulator: %v", err)
	}

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		st := sim.Status(ctx, connID)
		if !st.Running && st.PublishedCount == 10 {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}

	finalSt := sim.Status(ctx, connID)
	if finalSt.Running {
		t.Fatalf("expected finite simulation to stop automatically, status=%+v", finalSt)
	}
	if finalSt.PublishedCount != 10 {
		t.Fatalf("expected 10 published messages (5 devices * 2), got %d", finalSt.PublishedCount)
	}
	if finalSt.ErrorCount != 0 || finalSt.FailedDevices != 0 {
		t.Fatalf("expected 0 errors, got %+v", finalSt)
	}

	pubMu.Lock()
	uniqueClients := make(map[string]int)
	for _, p := range pubs {
		uniqueClients[p.clientID]++
		if !strings.HasPrefix(p.topic, "sensors/edge-") {
			t.Fatalf("unexpected topic %s", p.topic)
		}
	}
	pubMu.Unlock()

	if len(uniqueClients) != 5 {
		t.Fatalf("expected 5 unique simulated client IDs, got %d (%+v)", len(uniqueClients), uniqueClients)
	}
	for _, c := range clients {
		if !c.closed.Load() {
			t.Fatalf("expected client %s to be closed after completion", c.clientID)
		}
	}
}

func TestSimulatorStopAndDialErrors(t *testing.T) {
	db, connID, cleanup := openSimulatorTestDB(t)
	defer cleanup()

	ctx := context.Background()
	sim := NewSimulator(db, nil)
	defer sim.CloseAll()

	var dialSeq atomic.Int32
	var clientsMu sync.Mutex
	var clients []*mockSimClient
	sim.dial = func(_ context.Context, _ string, opts mqttclient.Options) (simClient, error) {
		idx := dialSeq.Add(1)
		if idx == 2 {
			return nil, errors.New("dial refused " + strconv.Itoa(int(idx)))
		}
		c := &mockSimClient{clientID: opts.ClientID}
		clientsMu.Lock()
		clients = append(clients, c)
		clientsMu.Unlock()
		return c, nil
	}

	_, err := sim.Start(ctx, SimulatorConfig{
		ConnectionID:      connID,
		DeviceCount:       3,
		ClientIDPrefix:    "sim-",
		TopicTemplate:     "sim/{{deviceId}}",
		PayloadTemplate:   "hi",
		IntervalMs:        120,
		MessagesPerDevice: 0, // continuous until stopped
	})
	if err != nil {
		t.Fatalf("start continuous sim: %v", err)
	}

	time.Sleep(220 * time.Millisecond)
	stopped := sim.Stop(ctx, connID)
	if stopped.Running {
		t.Fatalf("expected simulator stopped, got %+v", stopped)
	}
	if stopped.FailedDevices != 1 {
		t.Fatalf("expected 1 failed device dial, got %d", stopped.FailedDevices)
	}
	if stopped.PublishedCount < 2 {
		t.Fatalf("expected remaining 2 devices to publish at least once each, got %d", stopped.PublishedCount)
	}

	clientsMu.Lock()
	defer clientsMu.Unlock()
	for _, c := range clients {
		if !c.closed.Load() {
			t.Fatalf("expected client %s closed on Stop()", c.clientID)
		}
	}
}

func TestSimulatorStopsBeforeProfileRemoval(t *testing.T) {
	for _, mode := range []string{"delete", "replace"} {
		t.Run(mode, func(t *testing.T) {
			db, connID, cleanup := openSimulatorTestDB(t)
			defer cleanup()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			sim := NewSimulator(db, nil)
			defer sim.CloseAll()
			clients := NewConnectionsWithSimulator(db, sim)
			backup := NewBackup(db, t.TempDir(), "test", &BackupHooks{
				OnBeforeReplace: func() func() { return HoldSimulatorsForWorkspaceReplace(sim) },
			})
			defer backup.Close()
			snapshot, err := backup.CreateNow(ctx, "")
			if err != nil {
				t.Fatal(err)
			}

			published := make(chan struct{}, 1)
			client := &mockSimClient{onPublish: func(recordedSimPub) {
				select {
				case published <- struct{}{}:
				default:
				}
			}}
			sim.dial = func(context.Context, string, mqttclient.Options) (simClient, error) {
				return client, nil
			}
			cfg := SimulatorConfig{ConnectionID: connID, TopicTemplate: "test/telemetry", DeviceCount: 1, IntervalMs: 100}
			if _, err := sim.Start(ctx, cfg); err != nil {
				t.Fatal(err)
			}
			select {
			case <-published:
			case <-ctx.Done():
				t.Fatal("simulator did not publish")
			}

			if mode == "delete" {
				err = clients.DeleteConnection(ctx, connID)
			} else {
				_, err = backup.Restore(ctx, snapshot.ID, "replace")
			}
			if err != nil {
				t.Fatal(err)
			}
			if !client.closed.Load() || sim.Status(ctx, connID).Running {
				t.Fatal("profile operation returned before the simulated client stopped")
			}
			if mode == "delete" {
				if _, err := sim.Start(ctx, cfg); err == nil {
					t.Fatal("deleted profile could still start a simulator")
				}
			}
		})
	}
}
