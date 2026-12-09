package workspace

import (
	"context"
	crand "crypto/rand"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"mqtt-pilot/internal/mqttclient"
)

// SimulatorConfig configures a concurrent multi-device virtual publish workload.
type SimulatorConfig struct {
	ConnectionID      int64  `json:"connectionId"`
	DeviceCount       int    `json:"deviceCount"`
	ClientIDPrefix    string `json:"clientIdPrefix"`
	TopicTemplate     string `json:"topicTemplate"`
	PayloadTemplate   string `json:"payloadTemplate"`
	QoS               int    `json:"qos"`
	Retained          bool   `json:"retained"`
	IntervalMs        int    `json:"intervalMs"`
	MessagesPerDevice int    `json:"messagesPerDevice"`
	RampUpMs          int    `json:"rampUpMs"`
}

// SimulatorStatus reports live telemetry for a multi-device simulation run.
type SimulatorStatus struct {
	ConnectionID     int64  `json:"connectionId"`
	Running          bool   `json:"running"`
	TargetDevices    int    `json:"targetDevices"`
	ConnectedDevices int    `json:"connectedDevices"`
	FailedDevices    int    `json:"failedDevices"`
	PublishedCount   int64  `json:"publishedCount"`
	ErrorCount       int64  `json:"errorCount"`
	StartedAtMs      int64  `json:"startedAtMs"`
	ElapsedMs        int64  `json:"elapsedMs"`
	LastError        string `json:"lastError,omitempty"`
}

type simClient interface {
	Publish(ctx context.Context, topic string, payload []byte, qos byte, retained bool) error
	Close(ctx context.Context) error
}

type simDialFunc func(ctx context.Context, protocolVersion string, opts mqttclient.Options) (simClient, error)

type simulatorRun struct {
	runID         uint64
	connectionID  int64
	startedAt     time.Time
	targetDevices int
	cancel        context.CancelFunc
	wg            sync.WaitGroup
	done          chan struct{}

	connectedDevices atomic.Int32
	failedDevices    atomic.Int32
	publishedCount   atomic.Int64
	errorCount       atomic.Int64

	errMu     sync.Mutex
	lastError string
}

func (r *simulatorRun) setLastError(msg string) {
	if msg == "" {
		return
	}
	r.errMu.Lock()
	r.lastError = msg
	r.errMu.Unlock()
}

func (r *simulatorRun) snapshot(running bool) SimulatorStatus {
	r.errMu.Lock()
	lastErr := r.lastError
	r.errMu.Unlock()

	elapsed := time.Since(r.startedAt).Milliseconds()
	if elapsed < 0 {
		elapsed = 0
	}

	return SimulatorStatus{
		ConnectionID:     r.connectionID,
		Running:          running,
		TargetDevices:    r.targetDevices,
		ConnectedDevices: int(r.connectedDevices.Load()),
		FailedDevices:    int(r.failedDevices.Load()),
		PublishedCount:   r.publishedCount.Load(),
		ErrorCount:       r.errorCount.Load(),
		StartedAtMs:      r.startedAt.UnixMilli(),
		ElapsedMs:        elapsed,
		LastError:        lastErr,
	}
}

// Simulator manages concurrent multi-device virtual MQTT publishers per connection.
type Simulator struct {
	db       *sql.DB
	onStatus func(SimulatorStatus)
	dial     simDialFunc

	// lifecycle serializes profile changes with starting or stopping runs.
	lifecycle sync.Mutex
	mu        sync.Mutex
	nextID    uint64
	runs      map[int64]*simulatorRun
	statuses  map[int64]SimulatorStatus
}

// NewSimulator constructs a Simulator bound to SQLite connection profiles.
func NewSimulator(db *sql.DB, onStatus func(SimulatorStatus)) *Simulator {
	return &Simulator{
		db:       db,
		onStatus: onStatus,
		dial: func(ctx context.Context, protocolVersion string, opts mqttclient.Options) (simClient, error) {
			return mqttclient.NewSession(ctx, protocolVersion, opts, nil, mqttclient.SessionCallbacks{})
		},
		runs:     make(map[int64]*simulatorRun),
		statuses: make(map[int64]SimulatorStatus),
	}
}

var simPlaceholderRE = regexp.MustCompile(`\{\{\s*([A-Za-z_][A-Za-z0-9_]*)(?:\(\s*([^)]*?)\s*\))?\s*\}\}`)

func newUUIDv4() string {
	var b [16]byte
	if _, err := crand.Read(b[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func renderSimulatorTemplate(tmpl string, deviceID string, deviceIndex int, seq int64, now time.Time) string {
	if !strings.Contains(tmpl, "{{") {
		return tmpl
	}
	tsSec := strconv.FormatInt(now.Unix(), 10)
	tsMs := strconv.FormatInt(now.UnixMilli(), 10)
	var isoCached string

	return simPlaceholderRE.ReplaceAllStringFunc(tmpl, func(full string) string {
		m := simPlaceholderRE.FindStringSubmatch(full)
		if len(m) < 2 {
			return full
		}
		name := strings.TrimSpace(m[1])
		argsRaw := ""
		hasArgs := len(m) >= 3 && strings.Contains(full, "(")
		if hasArgs {
			argsRaw = strings.TrimSpace(m[2])
		}

		switch {
		case name == "deviceId" && !hasArgs:
			return deviceID
		case name == "deviceIndex" && !hasArgs:
			return strconv.Itoa(deviceIndex)
		case name == "seq" && !hasArgs:
			return strconv.FormatInt(seq, 10)
		case name == "timestamp" && !hasArgs:
			return tsSec
		case name == "timestampMs" && !hasArgs:
			return tsMs
		case name == "isoTime" && !hasArgs:
			if isoCached == "" {
				isoCached = now.UTC().Format(time.RFC3339Nano)
			}
			return isoCached
		case name == "uuid" && !hasArgs:
			return newUUIDv4()
		case name == "randomInt" && hasArgs:
			parts := strings.Split(argsRaw, ",")
			if len(parts) != 2 {
				return full
			}
			a, err1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
			b, err2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
			if err1 != nil || err2 != nil {
				return full
			}
			lo := int(math.Ceil(math.Min(a, b)))
			hi := int(math.Floor(math.Max(a, b)))
			if hi < lo {
				lo, hi = hi, lo
			}
			return strconv.Itoa(lo + rand.IntN(hi-lo+1))
		case name == "randomFloat" && hasArgs:
			parts := strings.Split(argsRaw, ",")
			if len(parts) < 2 || len(parts) > 3 {
				return full
			}
			a, err1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
			b, err2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
			if err1 != nil || err2 != nil {
				return full
			}
			decimals := 2
			if len(parts) == 3 {
				if d, err := strconv.Atoi(strings.TrimSpace(parts[2])); err == nil && d >= 0 && d <= 8 {
					decimals = d
				}
			}
			lo := math.Min(a, b)
			hi := math.Max(a, b)
			val := lo + rand.Float64()*(hi-lo)
			return strconv.FormatFloat(val, 'f', decimals, 64)
		default:
			return full
		}
	})
}

func (s *Simulator) loadConnection(ctx context.Context, connectionID int64) (Connection, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return Connection{}, fmt.Errorf("read connection: %w", err)
	}
	defer tx.Rollback()
	return loadConnectionRow(ctx, tx, connectionID)
}

func (s *Simulator) emitStatus(st SimulatorStatus) {
	if s.onStatus != nil {
		s.onStatus(st)
	}
}

func clampInt(v, minVal, maxVal int) int {
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

// Start launches concurrent simulated devices targeting cfg.ConnectionID.
func (s *Simulator) Start(ctx context.Context, cfg SimulatorConfig) (SimulatorStatus, error) {
	s.lifecycle.Lock()
	defer s.lifecycle.Unlock()
	if s.db == nil {
		return SimulatorStatus{}, errors.New("数据库未初始化")
	}
	topicTmpl := strings.TrimSpace(cfg.TopicTemplate)
	if topicTmpl == "" {
		return SimulatorStatus{}, errors.New("请输入模拟发布主题模板")
	}

	deviceCount := clampInt(cfg.DeviceCount, 1, 100)
	intervalMs := clampInt(cfg.IntervalMs, 100, 60_000)
	rampUpMs := clampInt(cfg.RampUpMs, 0, 30_000)
	qos := clampInt(cfg.QoS, 0, 2)
	msgsPerDevice := cfg.MessagesPerDevice
	if msgsPerDevice < 0 {
		msgsPerDevice = 0
	}
	prefix := strings.TrimSpace(cfg.ClientIDPrefix)
	if prefix == "" {
		prefix = "sim-dev-"
	}

	conn, err := s.loadConnection(ctx, cfg.ConnectionID)
	if err != nil {
		return SimulatorStatus{}, err
	}
	prepared, fullURL, err := prepareConnection(conn, true)
	if err != nil {
		return SimulatorStatus{}, err
	}

	var tlsCfg *tls.Config
	if prepared.TLSEnabled || prepared.AuthType == "cert" {
		tlsCfg, err = mqttclient.BuildTLSConfig(
			prepared.CACertPath,
			prepared.ClientCertPath,
			prepared.ClientKeyPath,
		)
		if err != nil {
			return SimulatorStatus{}, err
		}
	}

	username, password := prepared.Username, prepared.Password
	if prepared.AuthType != "basic" {
		username, password = "", ""
	}

	// Stop any prior simulation running for the same connection first.
	s.stopAndWait(cfg.ConnectionID)

	runCtx, cancel := context.WithCancel(context.Background())

	s.mu.Lock()
	s.nextID++
	runID := s.nextID
	run := &simulatorRun{
		runID:         runID,
		connectionID:  cfg.ConnectionID,
		startedAt:     time.Now(),
		targetDevices: deviceCount,
		cancel:        cancel,
		done:          make(chan struct{}),
	}
	s.runs[cfg.ConnectionID] = run
	initialStatus := run.snapshot(true)
	s.statuses[cfg.ConnectionID] = initialStatus
	s.mu.Unlock()

	s.emitStatus(initialStatus)

	interval := time.Duration(intervalMs) * time.Millisecond
	connectTimeout := time.Duration(max(5, prepared.ConnectTimeout)) * time.Second
	keepAlive := time.Duration(max(10, prepared.KeepAlive)) * time.Second

	for idx := 1; idx <= deviceCount; idx++ {
		deviceIndex := idx
		deviceID := fmt.Sprintf("%s%03d", prefix, deviceIndex)
		var startDelay time.Duration
		if rampUpMs > 0 && deviceCount > 1 {
			startDelay = time.Duration(int64(rampUpMs)*int64(deviceIndex-1)/int64(deviceCount-1)) * time.Millisecond
		}

		run.wg.Add(1)
		go func() {
			defer run.wg.Done()

			if startDelay > 0 {
				timer := time.NewTimer(startDelay)
				select {
				case <-runCtx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}

			cleanStart := true
			devOpts := mqttclient.Options{
				BrokerURL:      fullURL,
				ClientID:       deviceID,
				Username:       username,
				Password:       password,
				TLSConfig:      tlsCfg,
				KeepAlive:      keepAlive,
				ConnectTimeout: connectTimeout,
				AutoReconnect:  false,
				CleanStart:     &cleanStart,
			}

			dialCtx, cancelDial := context.WithTimeout(runCtx, connectTimeout)
			client, dialErr := s.dial(dialCtx, prepared.ProtocolVersion, devOpts)
			cancelDial()
			if dialErr != nil {
				if runCtx.Err() == nil {
					run.failedDevices.Add(1)
					run.errorCount.Add(1)
					run.setLastError(fmt.Sprintf("%s: %v", deviceID, dialErr))
				}
				return
			}

			run.connectedDevices.Add(1)
			defer func() {
				run.connectedDevices.Add(-1)
				closeCtx, cancelClose := context.WithTimeout(context.Background(), 2*time.Second)
				_ = client.Close(closeCtx)
				cancelClose()
			}()

			var seq int64
			sendOne := func() bool {
				seq++
				now := time.Now()
				renderedTopic := strings.TrimSpace(renderSimulatorTemplate(topicTmpl, deviceID, deviceIndex, seq, now))
				renderedPayload := renderSimulatorTemplate(cfg.PayloadTemplate, deviceID, deviceIndex, seq, now)
				if renderedTopic == "" {
					return true
				}
				pubCtx, cancelPub := context.WithTimeout(runCtx, 8*time.Second)
				err := client.Publish(pubCtx, renderedTopic, []byte(renderedPayload), byte(qos), cfg.Retained)
				cancelPub()
				if err != nil {
					if runCtx.Err() == nil {
						run.errorCount.Add(1)
						run.setLastError(fmt.Sprintf("%s: %v", deviceID, err))
					}
				} else {
					run.publishedCount.Add(1)
				}
				return msgsPerDevice <= 0 || int(seq) < msgsPerDevice
			}

			if !sendOne() {
				return
			}

			ticker := time.NewTicker(interval)
			defer ticker.Stop()

			for {
				select {
				case <-runCtx.Done():
					return
				case <-ticker.C:
					if !sendOne() {
						return
					}
				}
			}
		}()
	}

	// Coordinator monitors worker completion and pushes throttled live metrics.
	go func() {
		defer close(run.done)
		done := make(chan struct{})
		go func() {
			run.wg.Wait()
			close(done)
		}()

		ticker := time.NewTicker(350 * time.Millisecond)
		defer ticker.Stop()

		for {
			select {
			case <-done:
				finalStatus := run.snapshot(false)
				s.mu.Lock()
				if cur, ok := s.runs[run.connectionID]; ok && cur.runID == run.runID {
					delete(s.runs, run.connectionID)
				}
				if existing, has := s.statuses[run.connectionID]; !has || existing.StartedAtMs <= finalStatus.StartedAtMs {
					s.statuses[run.connectionID] = finalStatus
				}
				s.mu.Unlock()
				s.emitStatus(finalStatus)
				return
			case <-ticker.C:
				snap := run.snapshot(true)
				s.mu.Lock()
				if cur, ok := s.runs[run.connectionID]; ok && cur.runID == run.runID {
					s.statuses[run.connectionID] = snap
				}
				s.mu.Unlock()
				s.emitStatus(snap)
			}
		}
	}()

	return initialStatus, nil
}

func (s *Simulator) stopAndWait(connectionID int64) *simulatorRun {
	s.mu.Lock()
	run := s.runs[connectionID]
	s.mu.Unlock()

	if run == nil {
		return nil
	}
	run.cancel()
	<-run.done
	return run
}

// Stop halts any active simulator run for connectionID and waits for simulated clients to disconnect.
func (s *Simulator) Stop(_ context.Context, connectionID int64) SimulatorStatus {
	s.lifecycle.Lock()
	defer s.lifecycle.Unlock()
	run := s.stopAndWait(connectionID)

	var st SimulatorStatus
	s.mu.Lock()
	if run != nil {
		st = run.snapshot(false)
		if cur, ok := s.runs[connectionID]; ok && cur.runID == run.runID {
			delete(s.runs, connectionID)
		}
		s.statuses[connectionID] = st
	} else if existing, ok := s.statuses[connectionID]; ok {
		st = existing
		st.Running = false
		s.statuses[connectionID] = st
	} else {
		st = SimulatorStatus{ConnectionID: connectionID}
	}
	s.mu.Unlock()
	return st
}

// Status returns the latest simulator telemetry for connectionID.
func (s *Simulator) Status(_ context.Context, connectionID int64) SimulatorStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	if run, ok := s.runs[connectionID]; ok {
		return run.snapshot(true)
	}
	if st, ok := s.statuses[connectionID]; ok {
		return st
	}
	return SimulatorStatus{ConnectionID: connectionID}
}

// ListStatuses returns the current or last-known simulator statuses across all connections.
func (s *Simulator) ListStatuses(_ context.Context) []SimulatorStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]SimulatorStatus, 0, len(s.statuses))
	for connID, st := range s.statuses {
		if run, ok := s.runs[connID]; ok {
			out = append(out, run.snapshot(true))
		} else {
			out = append(out, st)
		}
	}
	return out
}

// HoldSimulatorsForWorkspaceReplace stops all runs and prevents new ones
// from reading profiles until the caller releases the hold after restore.
func HoldSimulatorsForWorkspaceReplace(s *Simulator) func() {
	s.lifecycle.Lock()
	s.stopAll()
	return s.lifecycle.Unlock
}

// CloseAll stops every active simulator run during application shutdown.
func (s *Simulator) CloseAll() {
	s.lifecycle.Lock()
	defer s.lifecycle.Unlock()
	s.stopAll()
}

// stopAll requires the lifecycle lock.
func (s *Simulator) stopAll() {
	s.mu.Lock()
	runs := make([]*simulatorRun, 0, len(s.runs))
	for _, r := range s.runs {
		runs = append(runs, r)
	}
	s.mu.Unlock()

	for _, r := range runs {
		r.cancel()
	}
	for _, r := range runs {
		<-r.done
	}
}
