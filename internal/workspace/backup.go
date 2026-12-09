package workspace

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	backupSchemaVersion    = 2
	defaultIntervalMinutes = 1440
	defaultMaxCount        = 20
	defaultMaxTotalSizeMB  = 50
)

// BackupPolicy controls automatic backup cadence and local retention limits.
type BackupPolicy struct {
	AutoEnabled        bool   `json:"autoEnabled"`
	IntervalMinutes    int    `json:"intervalMinutes"`
	MaxCount           int    `json:"maxCount"`
	MaxTotalSizeMB     int    `json:"maxTotalSizeMB"`
	EncryptionEnabled  bool   `json:"encryptionEnabled"`
	EncryptionPassword string `json:"encryptionPassword,omitempty"`
}

// BackupRecord summarizes a stored backup snapshot shown in the history UI.
type BackupRecord struct {
	ID               string `json:"id"`
	FileName         string `json:"fileName"`
	FilePath         string `json:"filePath"`
	CreatedAt        string `json:"createdAt"`
	CreatedAtMs      int64  `json:"createdAtMs"`
	Trigger          string `json:"trigger"`
	AppVersion       string `json:"appVersion"`
	SizeBytes        int64  `json:"sizeBytes"`
	Folders          int    `json:"folders"`
	Connections      int    `json:"connections"`
	Subscriptions    int    `json:"subscriptions"`
	PublishTemplates int    `json:"publishTemplates"`
	HasClientData    bool   `json:"hasClientData"`
	Encrypted        bool   `json:"encrypted,omitempty"`
	ContentHash      string `json:"contentHash"`
}

// BackupOverview describes the backup folder path, active policy, and stored snapshots.
type BackupOverview struct {
	BackupDir    string         `json:"backupDir"`
	Policy       BackupPolicy   `json:"policy"`
	Records      []BackupRecord `json:"records"`
	TotalCount   int            `json:"totalCount"`
	TotalBytes   int64          `json:"totalBytes"`
	LastBackupMs int64          `json:"lastBackupMs"`
}

// RestoreResult reports restored counts alongside any automatic pre-restore safety snapshot and client data.
type RestoreResult struct {
	ImportResult
	PreRestoreBackupID string `json:"preRestoreBackupId,omitempty"`
	ClientDataJSON     string `json:"clientDataJson,omitempty"`
}

// BackupHooks provides OS folder opening, session tear-down before replace-restore, and UI update notifications.
type BackupHooks struct {
	OpenPath func(path string) error
	// OnBeforeReplace may return a function that releases a lifecycle hold
	// after the restore completes or fails.
	OnBeforeReplace func() func()
	OnUpdated       func(overview BackupOverview)
	OnBackupCreated func(rec BackupRecord)
}

type backupSummary struct {
	Folders          int  `json:"folders"`
	Connections      int  `json:"connections"`
	TopicFolders     int  `json:"topicFolders"`
	Subscriptions    int  `json:"subscriptions"`
	TemplateFolders  int  `json:"templateFolders"`
	PublishTemplates int  `json:"publishTemplates"`
	HasClientData    bool `json:"hasClientData,omitempty"`
}

type backupEnvelope struct {
	SchemaVersion int                       `json:"schemaVersion"`
	BackupID      string                    `json:"backupId"`
	CreatedAt     string                    `json:"createdAt"`
	CreatedAtMs   int64                     `json:"createdAtMs"`
	Trigger       string                    `json:"trigger"`
	AppVersion    string                    `json:"appVersion"`
	ContentHash   string                    `json:"contentHash"`
	Encrypted     bool                      `json:"encrypted,omitempty"`
	Summary       backupSummary             `json:"summary"`
	Workspace     *workspaceExportBundle    `json:"workspace,omitempty"`
	ClientData    json.RawMessage           `json:"clientData,omitempty"`
	CipherPayload *encryptedPayloadEnvelope `json:"cipherPayload,omitempty"`
}

type backupPlaintextPayload struct {
	Workspace  workspaceExportBundle `json:"workspace"`
	ClientData json.RawMessage       `json:"clientData,omitempty"`
}

// Backup manages scheduled/manual local backup snapshots, retention pruning, and safe restore.
type Backup struct {
	db        *sql.DB
	dataDir   string
	version   string
	hooksMu   sync.RWMutex
	hooks     BackupHooks
	mu        sync.Mutex
	wakeCh    chan struct{}
	stopOnce  sync.Once
	stopCh    chan struct{}
	workerWG  sync.WaitGroup
	startedMu sync.Mutex
	started   bool
}

// DefaultBackupPolicy returns safe out-of-the-box retention defaults (daily, up to 20 snapshots / 50 MB).
func DefaultBackupPolicy() BackupPolicy {
	return BackupPolicy{
		AutoEnabled:     true,
		IntervalMinutes: defaultIntervalMinutes,
		MaxCount:        defaultMaxCount,
		MaxTotalSizeMB:  defaultMaxTotalSizeMB,
	}
}

func normalizeBackupPolicy(p BackupPolicy) BackupPolicy {
	if p.IntervalMinutes <= 0 {
		p.IntervalMinutes = defaultIntervalMinutes
	} else {
		p.IntervalMinutes = clampInt(p.IntervalMinutes, 5, 43200)
	}
	if p.MaxCount <= 0 {
		p.MaxCount = defaultMaxCount
	} else {
		p.MaxCount = clampInt(p.MaxCount, 1, 500)
	}
	if p.MaxTotalSizeMB <= 0 {
		p.MaxTotalSizeMB = defaultMaxTotalSizeMB
	} else {
		p.MaxTotalSizeMB = clampInt(p.MaxTotalSizeMB, 1, 2048)
	}
	p.EncryptionPassword = strings.TrimSpace(p.EncryptionPassword)
	if !p.EncryptionEnabled {
		// Preserve password only if caller provided one; otherwise leave empty.
	}
	return p
}

// NewBackup creates a Backup service storing snapshots inside `<dataDir>/backups`.
func NewBackup(db *sql.DB, dataDir, appVersion string, hooks *BackupHooks) *Backup {
	var h BackupHooks
	if hooks != nil {
		h = *hooks
	}
	return &Backup{
		db:      db,
		dataDir: strings.TrimSpace(dataDir),
		version: strings.TrimSpace(appVersion),
		hooks:   h,
		wakeCh:  make(chan struct{}, 1),
		stopCh:  make(chan struct{}),
	}
}

func (b *Backup) setOnBackupCreated(fn func(BackupRecord)) {
	b.hooksMu.Lock()
	b.hooks.OnBackupCreated = fn
	b.hooksMu.Unlock()
}

func (b *Backup) emitBackupCreated(rec BackupRecord) {
	if rec.ID == "" {
		return
	}
	b.hooksMu.RLock()
	fn := b.hooks.OnBackupCreated
	b.hooksMu.RUnlock()
	if fn != nil {
		fn(rec)
	}
}

func (b *Backup) backupDir() string {
	if b.dataDir == "" {
		return ""
	}
	return filepath.Join(b.dataDir, "backups")
}

func (b *Backup) policyPath() string {
	if b.dataDir == "" {
		return ""
	}
	return filepath.Join(b.dataDir, "backup-policy.json")
}

func (b *Backup) loadPolicyLocked() BackupPolicy {
	path := b.policyPath()
	if path == "" {
		return DefaultBackupPolicy()
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return DefaultBackupPolicy()
	}
	var parsed BackupPolicy
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return DefaultBackupPolicy()
	}
	return normalizeBackupPolicy(parsed)
}

func (b *Backup) savePolicyLocked(policy BackupPolicy) error {
	path := b.policyPath()
	if path == "" {
		return errors.New("备份目录未初始化")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("create policy dir: %w", err)
	}
	encoded, err := json.MarshalIndent(policy, "", "  ")
	if err != nil {
		return fmt.Errorf("encode backup policy: %w", err)
	}
	return writeFilePrivateAtomic(path, encoded)
}

func writeFileAtomic(targetPath string, content []byte) error {
	dir := filepath.Dir(targetPath)
	tmpFile, err := os.CreateTemp(dir, ".tmp-backup-*")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpPath := tmpFile.Name()
	if _, err := tmpFile.Write(content); err != nil {
		_ = tmpFile.Close()
		_ = os.Remove(tmpPath)
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("rename backup file: %w", err)
	}
	return nil
}

func computeWorkspaceContentHash(bundle workspaceExportBundle, clientRaw json.RawMessage) string {
	canonical := bundle
	canonical.ExportedAt = ""
	rawWorkspace, _ := json.Marshal(canonical)
	h := sha256.New()
	h.Write(rawWorkspace)
	if len(clientRaw) > 0 {
		h.Write([]byte("|"))
		h.Write(clientRaw)
	}
	return hex.EncodeToString(h.Sum(nil))
}

func parseBackupRecordFromFile(fullPath string, info os.FileInfo) (BackupRecord, bool) {
	raw, err := os.ReadFile(fullPath)
	if err != nil {
		return BackupRecord{}, false
	}

	var env backupEnvelope
	if err := json.Unmarshal(raw, &env); err == nil && env.SchemaVersion >= 2 && env.BackupID != "" {
		createdMs := env.CreatedAtMs
		if createdMs <= 0 && env.CreatedAt != "" {
			if parsedTime, err := time.Parse(time.RFC3339, env.CreatedAt); err == nil {
				createdMs = parsedTime.UnixMilli()
			}
		}
		if createdMs <= 0 {
			createdMs = info.ModTime().UnixMilli()
		}
		trigger := strings.TrimSpace(env.Trigger)
		if trigger == "" {
			trigger = "manual"
		}
		return BackupRecord{
			ID:               env.BackupID,
			FileName:         info.Name(),
			FilePath:         fullPath,
			CreatedAt:        env.CreatedAt,
			CreatedAtMs:      createdMs,
			Trigger:          trigger,
			AppVersion:       env.AppVersion,
			SizeBytes:        info.Size(),
			Folders:          env.Summary.Folders,
			Connections:      env.Summary.Connections,
			Subscriptions:    env.Summary.Subscriptions,
			PublishTemplates: env.Summary.PublishTemplates,
			HasClientData:    env.Summary.HasClientData || (len(env.ClientData) > 0 && string(env.ClientData) != "null"),
			Encrypted:        env.Encrypted && env.CipherPayload != nil,
			ContentHash:      env.ContentHash,
		}, true
	}

	// Fallback: allow reading plain v1 export bundles if placed in backups dir manually.
	var legacy workspaceExportBundle
	if err := json.Unmarshal(raw, &legacy); err == nil &&
		(len(legacy.Connections) > 0 || len(legacy.PublishTemplates) > 0 || len(legacy.ConnectionFolders) > 0) {
		createdMs := info.ModTime().UnixMilli()
		if legacy.ExportedAt != "" {
			if parsedTime, err := time.Parse(time.RFC3339, legacy.ExportedAt); err == nil {
				createdMs = parsedTime.UnixMilli()
			}
		}
		return BackupRecord{
			ID:               info.Name(),
			FileName:         info.Name(),
			FilePath:         fullPath,
			CreatedAt:        legacy.ExportedAt,
			CreatedAtMs:      createdMs,
			Trigger:          "manual",
			SizeBytes:        info.Size(),
			Folders:          len(legacy.ConnectionFolders),
			Connections:      len(legacy.Connections),
			Subscriptions:    len(legacy.Subscriptions),
			PublishTemplates: len(legacy.PublishTemplates),
			ContentHash:      computeWorkspaceContentHash(legacy, nil),
		}, true
	}

	return BackupRecord{}, false
}

func (b *Backup) scanRecordsLocked() []BackupRecord {
	dir := b.backupDir()
	if dir == "" {
		return []BackupRecord{}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []BackupRecord{}
	}

	records := make([]BackupRecord, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".json") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		fullPath := filepath.Join(dir, entry.Name())
		if rec, ok := parseBackupRecordFromFile(fullPath, info); ok {
			records = append(records, rec)
		}
	}

	sort.Slice(records, func(i, j int) bool {
		if records[i].CreatedAtMs != records[j].CreatedAtMs {
			return records[i].CreatedAtMs > records[j].CreatedAtMs
		}
		return records[i].FileName > records[j].FileName
	})
	return records
}

func (b *Backup) buildOverviewLocked(policy BackupPolicy, records []BackupRecord) BackupOverview {
	var totalBytes int64
	var lastBackupMs int64
	for i, rec := range records {
		totalBytes += rec.SizeBytes
		if i == 0 || rec.CreatedAtMs > lastBackupMs {
			lastBackupMs = rec.CreatedAtMs
		}
	}
	return BackupOverview{
		BackupDir:    b.backupDir(),
		Policy:       policy,
		Records:      records,
		TotalCount:   len(records),
		TotalBytes:   totalBytes,
		LastBackupMs: lastBackupMs,
	}
}

func (b *Backup) pruneLocked(policy BackupPolicy) []BackupRecord {
	records := b.scanRecordsLocked()
	if len(records) <= 1 {
		return records
	}

	// Enforce MaxCount (records are sorted newest-first).
	if policy.MaxCount > 0 && len(records) > policy.MaxCount {
		for _, old := range records[policy.MaxCount:] {
			_ = os.Remove(old.FilePath)
		}
		records = records[:policy.MaxCount]
	}

	// Enforce MaxTotalSizeMB while always keeping at least the single newest backup.
	maxBytes := int64(policy.MaxTotalSizeMB) * 1024 * 1024
	if maxBytes > 0 && len(records) > 1 {
		var total int64
		for _, r := range records {
			total += r.SizeBytes
		}
		for len(records) > 1 && total > maxBytes {
			oldest := records[len(records)-1]
			_ = os.Remove(oldest.FilePath)
			total -= oldest.SizeBytes
			records = records[:len(records)-1]
		}
	}

	return records
}

func (b *Backup) emitUpdated(ov BackupOverview) {
	if b.hooks.OnUpdated != nil {
		b.hooks.OnUpdated(ov)
	}
}

func (b *Backup) createBackupLocked(
	ctx context.Context,
	trigger string,
	clientDataJSON string,
	skipIfUnchanged bool,
	skipIfEmpty bool,
) (BackupRecord, BackupOverview, bool, error) {
	if b.db == nil {
		return BackupRecord{}, BackupOverview{}, false, errors.New("数据库未初始化")
	}
	dir := b.backupDir()
	if dir == "" {
		return BackupRecord{}, BackupOverview{}, false, errors.New("备份目录未初始化")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return BackupRecord{}, BackupOverview{}, false, fmt.Errorf("create backup directory: %w", err)
	}

	bundle, err := exportWorkspaceBundle(ctx, b.db)
	if err != nil {
		return BackupRecord{}, BackupOverview{}, false, err
	}

	if skipIfEmpty &&
		len(bundle.ConnectionFolders) == 0 &&
		len(bundle.Connections) == 0 &&
		len(bundle.TopicFolders) == 0 &&
		len(bundle.Subscriptions) == 0 &&
		len(bundle.TemplateFolders) == 0 &&
		len(bundle.PublishTemplates) == 0 {
		policy := b.loadPolicyLocked()
		records := b.scanRecordsLocked()
		return BackupRecord{}, b.buildOverviewLocked(policy, records), false, nil
	}

	var clientRaw json.RawMessage
	if trimmedClient := strings.TrimSpace(clientDataJSON); trimmedClient != "" && json.Valid([]byte(trimmedClient)) {
		clientRaw = json.RawMessage(trimmedClient)
	}

	contentHash := computeWorkspaceContentHash(bundle, clientRaw)
	policy := b.loadPolicyLocked()

	if skipIfUnchanged {
		existing := b.scanRecordsLocked()
		if len(existing) > 0 && existing[0].ContentHash != "" && existing[0].ContentHash == contentHash {
			return existing[0], b.buildOverviewLocked(policy, existing), false, nil
		}
	}

	now := time.Now()
	stamp := now.Format("20060102-150405")
	id := fmt.Sprintf("mqtt-pilot-backup-%s-%03d-%s", stamp, now.UnixMilli()%1000, trigger)
	fileName := id + ".json"
	filePath := filepath.Join(dir, fileName)

	hasClient := len(clientRaw) > 0 && string(clientRaw) != "null"
	env := backupEnvelope{
		SchemaVersion: backupSchemaVersion,
		BackupID:      id,
		CreatedAt:     now.UTC().Format(time.RFC3339),
		CreatedAtMs:   now.UnixMilli(),
		Trigger:       trigger,
		AppVersion:    b.version,
		ContentHash:   contentHash,
		Summary: backupSummary{
			Folders:          len(bundle.ConnectionFolders),
			Connections:      len(bundle.Connections),
			TopicFolders:     len(bundle.TopicFolders),
			Subscriptions:    len(bundle.Subscriptions),
			TemplateFolders:  len(bundle.TemplateFolders),
			PublishTemplates: len(bundle.PublishTemplates),
			HasClientData:    hasClient,
		},
	}

	if policy.EncryptionEnabled {
		if strings.TrimSpace(policy.EncryptionPassword) == "" {
			return BackupRecord{}, BackupOverview{}, false, errors.New("已启用备份加密，但未设置加密密码")
		}
		plainBytes, marshalErr := json.Marshal(backupPlaintextPayload{
			Workspace:  bundle,
			ClientData: clientRaw,
		})
		if marshalErr != nil {
			return BackupRecord{}, BackupOverview{}, false, fmt.Errorf("encode backup payload for encryption: %w", marshalErr)
		}
		enc, encErr := encryptBackupPayload(plainBytes, policy.EncryptionPassword)
		if encErr != nil {
			return BackupRecord{}, BackupOverview{}, false, encErr
		}
		env.SchemaVersion = 3
		env.Encrypted = true
		env.CipherPayload = enc
	} else {
		bundleCopy := bundle
		env.Workspace = &bundleCopy
		env.ClientData = clientRaw
	}

	encoded, err := json.MarshalIndent(env, "", "  ")
	if err != nil {
		return BackupRecord{}, BackupOverview{}, false, fmt.Errorf("encode backup snapshot: %w", err)
	}
	if err := writeFileAtomic(filePath, encoded); err != nil {
		return BackupRecord{}, BackupOverview{}, false, err
	}

	records := b.pruneLocked(policy)
	overview := b.buildOverviewLocked(policy, records)

	var created BackupRecord
	for _, r := range records {
		if r.ID == id {
			created = r
			break
		}
	}
	if created.ID == "" {
		if info, statErr := os.Stat(filePath); statErr == nil {
			created, _ = parseBackupRecordFromFile(filePath, info)
		}
	}
	return created, overview, true, nil
}

// Overview returns the active backup retention policy and all locally stored backup records.
func (b *Backup) Overview(_ context.Context) (BackupOverview, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	policy := b.loadPolicyLocked()
	records := b.scanRecordsLocked()
	return b.buildOverviewLocked(policy, records), nil
}

// SavePolicy updates auto-backup interval and retention limits, pruning older snapshots immediately.
func (b *Backup) SavePolicy(_ context.Context, policy BackupPolicy) (BackupOverview, error) {
	normalized := normalizeBackupPolicy(policy)
	if normalized.EncryptionEnabled && normalized.EncryptionPassword == "" {
		return BackupOverview{}, errors.New("启用备份加密时必须设置加密密码")
	}

	b.mu.Lock()
	if err := b.savePolicyLocked(normalized); err != nil {
		b.mu.Unlock()
		return BackupOverview{}, err
	}
	records := b.pruneLocked(normalized)
	overview := b.buildOverviewLocked(normalized, records)
	b.mu.Unlock()

	select {
	case b.wakeCh <- struct{}{}:
	default:
	}
	b.emitUpdated(overview)
	return overview, nil
}

// CreateNow immediately creates a manual workspace backup snapshot and applies retention pruning.
func (b *Backup) CreateNow(ctx context.Context, clientDataJSON string) (BackupRecord, error) {
	return b.createManualSnapshot(ctx, clientDataJSON, true)
}

func (b *Backup) createManualSnapshot(ctx context.Context, clientDataJSON string, notifyCreated bool) (BackupRecord, error) {
	b.mu.Lock()
	rec, overview, created, err := b.createBackupLocked(ctx, "manual", clientDataJSON, false, false)
	b.mu.Unlock()
	if err != nil {
		return BackupRecord{}, err
	}
	if created {
		b.emitUpdated(overview)
		if notifyCreated {
			b.emitBackupCreated(rec)
		}
	}
	return rec, nil
}

func resolveSafeBackupPath(dir, backupIDOrFile string) (string, error) {
	cleanID := strings.TrimSpace(backupIDOrFile)
	if cleanID == "" || strings.Contains(cleanID, "..") || strings.ContainsAny(cleanID, `/\`) {
		return "", errors.New("无效的备份标识")
	}
	fileName := cleanID
	if !strings.HasSuffix(strings.ToLower(fileName), ".json") {
		fileName += ".json"
	}
	fullPath := filepath.Join(dir, fileName)
	absDir, err1 := filepath.Abs(dir)
	absTarget, err2 := filepath.Abs(fullPath)
	if err1 != nil || err2 != nil || filepath.Dir(absTarget) != absDir {
		return "", errors.New("无效的备份文件路径")
	}
	return fullPath, nil
}

// Restore restores workspace entities from the chosen backup snapshot (`mode`: "replace" or "merge").
func (b *Backup) Restore(ctx context.Context, backupID string, mode string) (RestoreResult, error) {
	return b.RestoreWithPassword(ctx, backupID, mode, "")
}

// RestoreWithPassword restores workspace entities from a plain or AES-256-GCM encrypted backup snapshot.
func (b *Backup) RestoreWithPassword(ctx context.Context, backupID string, mode string, password string) (RestoreResult, error) {
	if b.db == nil {
		return RestoreResult{}, errors.New("数据库未初始化")
	}
	dir := b.backupDir()
	if dir == "" {
		return RestoreResult{}, errors.New("备份目录未初始化")
	}

	targetPath, err := resolveSafeBackupPath(dir, backupID)
	if err != nil {
		return RestoreResult{}, err
	}

	raw, err := os.ReadFile(targetPath)
	if err != nil {
		return RestoreResult{}, fmt.Errorf("读取备份文件失败: %w", err)
	}

	var importBundle workspaceImportBundle
	var clientDataJSON string

	var envRaw struct {
		SchemaVersion int                       `json:"schemaVersion"`
		Encrypted     bool                      `json:"encrypted"`
		Workspace     json.RawMessage           `json:"workspace"`
		ClientData    json.RawMessage           `json:"clientData"`
		CipherPayload *encryptedPayloadEnvelope `json:"cipherPayload"`
	}
	if err := json.Unmarshal(raw, &envRaw); err != nil {
		return RestoreResult{}, errors.New("备份文件 JSON 格式无效")
	}

	if envRaw.Encrypted && envRaw.CipherPayload != nil {
		pass := strings.TrimSpace(password)
		if pass == "" {
			b.mu.Lock()
			pass = b.loadPolicyLocked().EncryptionPassword
			b.mu.Unlock()
		}
		plainBytes, decErr := decryptBackupPayload(envRaw.CipherPayload, pass)
		if decErr != nil {
			return RestoreResult{}, decErr
		}
		var plain backupPlaintextPayload
		if err := json.Unmarshal(plainBytes, &plain); err != nil {
			return RestoreResult{}, fmt.Errorf("解析解密后的备份数据失败: %w", err)
		}
		rawWorkspace, _ := json.Marshal(plain.Workspace)
		if err := json.Unmarshal(rawWorkspace, &importBundle); err != nil {
			return RestoreResult{}, fmt.Errorf("解析备份工作区数据失败: %w", err)
		}
		if len(plain.ClientData) > 0 && string(plain.ClientData) != "null" {
			clientDataJSON = string(plain.ClientData)
		}
	} else if envRaw.SchemaVersion >= 2 && len(envRaw.Workspace) > 0 {
		if err := json.Unmarshal(envRaw.Workspace, &importBundle); err != nil {
			return RestoreResult{}, fmt.Errorf("解析备份工作区数据失败: %w", err)
		}
		if len(envRaw.ClientData) > 0 && string(envRaw.ClientData) != "null" {
			clientDataJSON = string(envRaw.ClientData)
		}
	} else {
		if err := json.Unmarshal(raw, &importBundle); err != nil {
			return RestoreResult{}, fmt.Errorf("解析备份数据失败: %w", err)
		}
	}

	replaceMode := strings.ToLower(strings.TrimSpace(mode)) != "merge"

	b.mu.Lock()
	defer b.mu.Unlock()

	var preRestoreID string
	var overview BackupOverview
	if replaceMode {
		preRec, ov, created, preErr := b.createBackupLocked(ctx, "pre-restore", "", false, true)
		if preErr != nil {
			return RestoreResult{}, fmt.Errorf("创建恢复前保护备份失败: %w", preErr)
		}
		if created {
			if preRec.ID == "" {
				return RestoreResult{}, errors.New("未找到恢复前保护备份，已取消覆盖恢复")
			}
			preRestoreID = preRec.ID
			overview = ov
		}
		if b.hooks.OnBeforeReplace != nil {
			if release := b.hooks.OnBeforeReplace(); release != nil {
				defer release()
			}
		}
	}

	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return RestoreResult{}, fmt.Errorf("begin restore tx: %w", err)
	}
	defer tx.Rollback()

	if replaceMode {
		for _, table := range []string{
			"messages",
			"subscriptions",
			"topic_folders",
			"connections",
			"connection_folders",
			"publish_templates",
			"template_folders",
		} {
			if _, err := tx.ExecContext(ctx, "DELETE FROM "+table); err != nil {
				return RestoreResult{}, fmt.Errorf("clear table %s: %w", table, err)
			}
		}
	}

	connMap := make(map[int64]int64, len(importBundle.Connections))
	imported, err := importWorkspaceBundleTx(ctx, tx, importBundle, connMap)
	if err != nil {
		return RestoreResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return RestoreResult{}, fmt.Errorf("commit restore tx: %w", err)
	}

	if preRestoreID == "" {
		policy := b.loadPolicyLocked()
		records := b.scanRecordsLocked()
		overview = b.buildOverviewLocked(policy, records)
	}
	b.emitUpdated(overview)

	return RestoreResult{
		ImportResult:       imported,
		PreRestoreBackupID: preRestoreID,
		ClientDataJSON:     remapRestoredClientData(clientDataJSON, connMap),
	}, nil
}

// remapRestoredClientData translates connection-scoped rules through the
// import's ID map. Only explicitly global rules may keep a null connection ID.
func remapRestoredClientData(raw string, connMap map[int64]int64) string {
	var data map[string]json.RawMessage
	if json.Unmarshal([]byte(raw), &data) != nil || data == nil {
		return raw
	}
	var rules []json.RawMessage
	if json.Unmarshal(data["automationRules"], &rules) != nil || rules == nil {
		return raw
	}
	mapped := make([]json.RawMessage, 0, len(rules))
	for _, item := range rules {
		var rule map[string]json.RawMessage
		if json.Unmarshal(item, &rule) != nil || rule == nil {
			continue
		}
		scope, ok := rule["connectionId"]
		if !ok {
			continue
		}
		if string(scope) == "null" {
			mapped = append(mapped, item)
			continue
		}
		var oldID int64
		if json.Unmarshal(scope, &oldID) != nil || oldID <= 0 || connMap[oldID] <= 0 {
			continue
		}
		rule["connectionId"], _ = json.Marshal(connMap[oldID])
		encoded, _ := json.Marshal(rule)
		mapped = append(mapped, encoded)
	}
	data["automationRules"], _ = json.Marshal(mapped)
	encoded, _ := json.Marshal(data)
	return string(encoded)
}

// Delete deletes a stored backup snapshot by ID and returns the refreshed overview.
func (b *Backup) Delete(_ context.Context, backupID string) (BackupOverview, error) {
	dir := b.backupDir()
	if dir == "" {
		return BackupOverview{}, errors.New("备份目录未初始化")
	}
	targetPath, err := resolveSafeBackupPath(dir, backupID)
	if err != nil {
		return BackupOverview{}, err
	}

	b.mu.Lock()
	if err := os.Remove(targetPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		b.mu.Unlock()
		return BackupOverview{}, fmt.Errorf("删除备份文件失败: %w", err)
	}
	policy := b.loadPolicyLocked()
	records := b.scanRecordsLocked()
	overview := b.buildOverviewLocked(policy, records)
	b.mu.Unlock()

	b.emitUpdated(overview)
	return overview, nil
}

// OpenBackupDir opens the local backup storage directory in the OS file manager.
func (b *Backup) OpenBackupDir(_ context.Context) error {
	dir := b.backupDir()
	if dir == "" {
		return errors.New("备份目录未初始化")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create backup directory: %w", err)
	}
	if b.hooks.OpenPath == nil {
		return nil
	}
	return b.hooks.OpenPath(dir)
}

func (b *Backup) runAutoBackupCheckIfDue(ctx context.Context) {
	b.mu.Lock()
	policy := b.loadPolicyLocked()
	if !policy.AutoEnabled || b.db == nil || b.dataDir == "" {
		b.mu.Unlock()
		return
	}
	records := b.scanRecordsLocked()
	if len(records) > 0 {
		interval := time.Duration(policy.IntervalMinutes) * time.Minute
		if time.Since(time.UnixMilli(records[0].CreatedAtMs)) < interval {
			b.mu.Unlock()
			return
		}
	}
	rec, overview, created, err := b.createBackupLocked(ctx, "auto", "", true, true)
	b.mu.Unlock()

	if err == nil && created {
		b.emitUpdated(overview)
		b.emitBackupCreated(rec)
	}
}

// StartScheduler starts the background automatic backup ticker once.
func (b *Backup) StartScheduler() {
	b.startedMu.Lock()
	if b.started {
		b.startedMu.Unlock()
		return
	}
	b.started = true
	b.startedMu.Unlock()

	b.workerWG.Add(1)
	go func() {
		defer b.workerWG.Done()

		initialTimer := time.NewTimer(10 * time.Second)
		ticker := time.NewTicker(1 * time.Minute)
		defer initialTimer.Stop()
		defer ticker.Stop()

		for {
			select {
			case <-b.stopCh:
				return
			case <-initialTimer.C:
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				b.runAutoBackupCheckIfDue(ctx)
				cancel()
			case <-ticker.C:
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				b.runAutoBackupCheckIfDue(ctx)
				cancel()
			case <-b.wakeCh:
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				b.runAutoBackupCheckIfDue(ctx)
				cancel()
			}
		}
	}()
}

// Close stops the background auto-backup scheduler cleanly.
func (b *Backup) Close() {
	b.stopOnce.Do(func() {
		close(b.stopCh)
	})
	b.workerWG.Wait()
}

// readBackupBytes resolves a stored snapshot by backup ID or file name and returns its file name and raw JSON bytes.
func (b *Backup) readBackupBytes(backupID string) (string, []byte, error) {
	dir := b.backupDir()
	if dir == "" {
		return "", nil, errors.New("备份目录未初始化")
	}
	targetPath, err := resolveSafeBackupPath(dir, backupID)
	if err != nil {
		return "", nil, err
	}
	raw, err := os.ReadFile(targetPath)
	if err != nil {
		return "", nil, fmt.Errorf("读取备份文件失败: %w", err)
	}
	return filepath.Base(targetPath), raw, nil
}

// importExternalSnapshot validates a downloaded backup JSON payload, writes it into `<dataDir>/backups/`, and refreshes local overview.
func (b *Backup) importExternalSnapshot(_ context.Context, fileName string, raw []byte) (BackupRecord, error) {
	if len(raw) == 0 {
		return BackupRecord{}, errors.New("备份文件内容为空")
	}
	dir := b.backupDir()
	if dir == "" {
		return BackupRecord{}, errors.New("备份目录未初始化")
	}
	targetPath, err := resolveSafeBackupPath(dir, fileName)
	if err != nil {
		return BackupRecord{}, err
	}

	if err := validateBackupPayload(raw); err != nil {
		return BackupRecord{}, err
	}

	b.mu.Lock()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		b.mu.Unlock()
		return BackupRecord{}, fmt.Errorf("创建备份目录失败: %w", err)
	}
	if err := writeFileAtomic(targetPath, raw); err != nil {
		b.mu.Unlock()
		return BackupRecord{}, err
	}
	info, statErr := os.Stat(targetPath)
	if statErr != nil {
		b.mu.Unlock()
		return BackupRecord{}, fmt.Errorf("读取已保存备份失败: %w", statErr)
	}
	rec, ok := parseBackupRecordFromFile(targetPath, info)
	if !ok {
		_ = os.Remove(targetPath)
		b.mu.Unlock()
		return BackupRecord{}, errors.New("下载的文件不是有效的 MQTT Pilot 备份快照")
	}
	policy := b.loadPolicyLocked()
	records := b.scanRecordsLocked()
	overview := b.buildOverviewLocked(policy, records)
	b.mu.Unlock()

	b.emitUpdated(overview)
	return rec, nil
}

func validateBackupPayload(raw []byte) error {
	var env backupEnvelope
	if err := json.Unmarshal(raw, &env); err == nil && env.SchemaVersion >= 2 && env.BackupID != "" {
		return nil
	}
	var legacy workspaceExportBundle
	if err := json.Unmarshal(raw, &legacy); err == nil &&
		(len(legacy.Connections) > 0 || len(legacy.PublishTemplates) > 0 || len(legacy.ConnectionFolders) > 0) {
		return nil
	}
	return errors.New("备份文件格式不受支持或已损坏")
}
