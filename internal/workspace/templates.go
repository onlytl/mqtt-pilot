package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// TemplateFolder is a global grouping directory in the shared publish template library.
type TemplateFolder struct {
	ID       int64  `json:"id"`
	ParentID int64  `json:"parentId"`
	Name     string `json:"name"`
	Position int    `json:"position"`
}

// PublishTemplate stores a reusable MQTT publish preset in the shared global template library.
type PublishTemplate struct {
	ID         int64              `json:"id"`
	FolderID   int64              `json:"folderId"`
	Name       string             `json:"name"`
	Topic      string             `json:"topic"`
	Payload    string             `json:"payload"`
	QoS        int                `json:"qos"`
	Retained   bool               `json:"retained"`
	Format     string             `json:"format"`
	Properties *MessageProperties `json:"properties,omitempty"`
	Position   int                `json:"position"`
	UpdatedAt  int64              `json:"updatedAt"`
}

// TemplateCatalog is a consistent snapshot of all template folders and publish templates.
type TemplateCatalog struct {
	Folders   []TemplateFolder  `json:"folders"`
	Templates []PublishTemplate `json:"templates"`
}

// MoveTemplatesRequest moves one or more saved templates to a target folder (0 for ungrouped root).
type MoveTemplatesRequest struct {
	TemplateIDs    []int64 `json:"templateIds"`
	TargetFolderID int64   `json:"targetFolderId"`
}

// TemplateImportResult reports how many template folders and templates were imported.
type TemplateImportResult struct {
	Folders   int `json:"folders"`
	Templates int `json:"templates"`
}

type templateExportBundle struct {
	Kind          string            `json:"kind"`
	SchemaVersion int               `json:"schemaVersion"`
	ExportedAt    string            `json:"exportedAt"`
	Folders       []TemplateFolder  `json:"folders"`
	Templates     []PublishTemplate `json:"templates"`
}

type templateImportBundle struct {
	Kind             string            `json:"kind"`
	SchemaVersion    int               `json:"schemaVersion"`
	Folders          []TemplateFolder  `json:"folders"`
	Templates        []PublishTemplate `json:"templates"`
	TemplateFolders  []TemplateFolder  `json:"templateFolders"`
	PublishTemplates []PublishTemplate `json:"publishTemplates"`
}

// Templates manages persisted publish templates and folders in SQLite.
type Templates struct {
	db *sql.DB
}

// NewTemplates creates the publish template service backed by SQLite.
func NewTemplates(db *sql.DB) *Templates {
	return &Templates{db: db}
}

type sqlQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func normalizeTemplateFormat(format string) string {
	if strings.TrimSpace(strings.ToLower(format)) == "plaintext" {
		return "plaintext"
	}
	return "json"
}

func normalizeUniquePositiveIDs(ids []int64) []int64 {
	if len(ids) == 0 {
		return nil
	}
	seen := make(map[int64]struct{}, len(ids))
	out := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func listTemplateFolders(ctx context.Context, q sqlQuerier) ([]TemplateFolder, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, COALESCE(parent_id, 0), name, position
		FROM template_folders
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, fmt.Errorf("list template folders: %w", err)
	}
	defer rows.Close()

	folders := []TemplateFolder{}
	for rows.Next() {
		var folder TemplateFolder
		if err := rows.Scan(&folder.ID, &folder.ParentID, &folder.Name, &folder.Position); err != nil {
			return nil, fmt.Errorf("scan template folder: %w", err)
		}
		folders = append(folders, folder)
	}
	return folders, rows.Err()
}

func listPublishTemplates(ctx context.Context, q sqlQuerier) ([]PublishTemplate, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, COALESCE(folder_id, 0), name, topic, payload, qos, retained, format, properties_json, position, updated_at
		FROM publish_templates
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, fmt.Errorf("list publish templates: %w", err)
	}
	defer rows.Close()

	items := []PublishTemplate{}
	for rows.Next() {
		var tpl PublishTemplate
		var retainedInt int
		var propsJSON string
		if err := rows.Scan(
			&tpl.ID,
			&tpl.FolderID,
			&tpl.Name,
			&tpl.Topic,
			&tpl.Payload,
			&tpl.QoS,
			&retainedInt,
			&tpl.Format,
			&propsJSON,
			&tpl.Position,
			&tpl.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan publish template: %w", err)
		}
		tpl.Retained = retainedInt != 0
		tpl.Format = normalizeTemplateFormat(tpl.Format)
		tpl.Properties = decodePropertiesJSON(propsJSON)
		items = append(items, tpl)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func ensureTemplateFolderExists(ctx context.Context, q sqlQuerier, folderID int64) error {
	if folderID == 0 {
		return nil
	}
	var id int64
	err := q.QueryRowContext(ctx, `SELECT id FROM template_folders WHERE id = ?`, folderID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return errors.New("所选分组目录不存在")
	}
	if err != nil {
		return fmt.Errorf("check template folder existence: %w", err)
	}
	return nil
}

func findOrCreateTemplateFolderPath(ctx context.Context, tx *sql.Tx, baseParentID int64, pathSegments []string) (int64, int, error) {
	parentID := baseParentID
	created := 0
	for _, rawSeg := range pathSegments {
		seg := strings.TrimSpace(rawSeg)
		if seg == "" {
			continue
		}
		var existingID int64
		err := tx.QueryRowContext(ctx, `
			SELECT id FROM template_folders
			WHERE COALESCE(parent_id, 0) = ? AND LOWER(TRIM(name)) = LOWER(?)
			ORDER BY position, id
			LIMIT 1`,
			parentID, seg,
		).Scan(&existingID)
		if err == nil {
			parentID = existingID
			continue
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return 0, created, fmt.Errorf("lookup template folder segment: %w", err)
		}

		var newID int64
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO template_folders (parent_id, name, position)
			VALUES (
				NULLIF(?, 0),
				?,
				COALESCE((SELECT MAX(position) + 1 FROM template_folders WHERE COALESCE(parent_id, 0) = ?), 0)
			)
			RETURNING id`,
			parentID, seg, parentID,
		).Scan(&newID); err != nil {
			return 0, created, fmt.Errorf("create template folder segment: %w", err)
		}
		parentID = newID
		created++
	}
	return parentID, created, nil
}

// List returns all saved publish templates ordered by tree position and name.
func (t *Templates) List(ctx context.Context) ([]PublishTemplate, error) {
	return listPublishTemplates(ctx, t.db)
}

// Catalog returns the global folder tree and all saved publish templates.
func (t *Templates) Catalog(ctx context.Context) (TemplateCatalog, error) {
	tx, err := t.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return TemplateCatalog{}, fmt.Errorf("read template catalog: %w", err)
	}
	defer tx.Rollback()

	folders, err := listTemplateFolders(ctx, tx)
	if err != nil {
		return TemplateCatalog{}, err
	}
	templates, err := listPublishTemplates(ctx, tx)
	if err != nil {
		return TemplateCatalog{}, err
	}
	return TemplateCatalog{
		Folders:   folders,
		Templates: templates,
	}, nil
}

// Save creates or updates a publish template in the global library.
func (t *Templates) Save(ctx context.Context, tpl PublishTemplate) (PublishTemplate, error) {
	tpl.Name = strings.TrimSpace(tpl.Name)
	if tpl.Name == "" {
		return PublishTemplate{}, errors.New("请输入模板名称")
	}
	tpl.Topic = strings.TrimSpace(tpl.Topic)
	if tpl.Topic == "" {
		return PublishTemplate{}, errors.New("请输入发布主题")
	}
	if tpl.QoS < 0 || tpl.QoS > 2 {
		tpl.QoS = 0
	}
	tpl.Format = normalizeTemplateFormat(tpl.Format)
	if tpl.FolderID < 0 {
		tpl.FolderID = 0
	}
	if err := ensureTemplateFolderExists(ctx, t.db, tpl.FolderID); err != nil {
		return PublishTemplate{}, err
	}
	normProps, err := normalizeWorkspaceProperties(tpl.Properties)
	if err != nil {
		return PublishTemplate{}, err
	}
	tpl.Properties = normProps
	propsJSON := encodePropertiesJSON(tpl.Properties)
	tpl.UpdatedAt = time.Now().UnixMilli()

	var statement string
	var args []any
	if tpl.ID == 0 {
		statement = `
			INSERT INTO publish_templates (folder_id, name, topic, payload, qos, retained, format, properties_json, position, updated_at)
			VALUES (
				NULLIF(?, 0),
				?,
				?,
				?,
				?,
				?,
				?,
				?,
				COALESCE((SELECT MAX(position) + 1 FROM publish_templates WHERE COALESCE(folder_id, 0) = ?), 0),
				?
			)
			RETURNING id, position`
		args = []any{
			tpl.FolderID,
			tpl.Name,
			tpl.Topic,
			tpl.Payload,
			tpl.QoS,
			boolToInt(tpl.Retained),
			tpl.Format,
			propsJSON,
			tpl.FolderID,
			tpl.UpdatedAt,
		}
	} else {
		statement = `
			UPDATE publish_templates
			SET folder_id = NULLIF(?, 0), name = ?, topic = ?, payload = ?, qos = ?, retained = ?, format = ?, properties_json = ?, updated_at = ?
			WHERE id = ?
			RETURNING id, position`
		args = []any{
			tpl.FolderID,
			tpl.Name,
			tpl.Topic,
			tpl.Payload,
			tpl.QoS,
			boolToInt(tpl.Retained),
			tpl.Format,
			propsJSON,
			tpl.UpdatedAt,
			tpl.ID,
		}
	}

	if err := t.db.QueryRowContext(ctx, statement, args...).Scan(&tpl.ID, &tpl.Position); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PublishTemplate{}, errors.New("发布模板已不存在")
		}
		return PublishTemplate{}, fmt.Errorf("save publish template: %w", err)
	}
	return tpl, nil
}

// Delete removes one publish template by ID.
func (t *Templates) Delete(ctx context.Context, id int64) error {
	if _, err := t.db.ExecContext(ctx, `DELETE FROM publish_templates WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete publish template: %w", err)
	}
	return nil
}

// BatchDelete removes multiple publish templates in a single transaction.
func (t *Templates) BatchDelete(ctx context.Context, ids []int64) (int, error) {
	uniqueIDs := normalizeUniquePositiveIDs(ids)
	if len(uniqueIDs) == 0 {
		return 0, nil
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin batch delete templates: %w", err)
	}
	defer tx.Rollback()

	deleted := 0
	for _, id := range uniqueIDs {
		res, err := tx.ExecContext(ctx, `DELETE FROM publish_templates WHERE id = ?`, id)
		if err != nil {
			return 0, fmt.Errorf("batch delete template: %w", err)
		}
		if rowsAffected, err := res.RowsAffected(); err == nil {
			deleted += int(rowsAffected)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit batch delete templates: %w", err)
	}
	return deleted, nil
}

// SaveFolder creates or updates a publish template grouping folder.
func (t *Templates) SaveFolder(ctx context.Context, folder TemplateFolder) (TemplateFolder, error) {
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.Name == "" {
		return TemplateFolder{}, errors.New("请输入分组目录名称")
	}
	if folder.ParentID < 0 {
		folder.ParentID = 0
	}
	if folder.ParentID != 0 {
		if err := ensureTemplateFolderExists(ctx, t.db, folder.ParentID); err != nil {
			return TemplateFolder{}, err
		}
	}

	if folder.ID == 0 {
		err := t.db.QueryRowContext(ctx, `
			INSERT INTO template_folders (parent_id, name, position)
			VALUES (
				NULLIF(?, 0),
				?,
				COALESCE((SELECT MAX(position) + 1 FROM template_folders WHERE COALESCE(parent_id, 0) = ?), 0)
			)
			RETURNING id, position`,
			folder.ParentID, folder.Name, folder.ParentID,
		).Scan(&folder.ID, &folder.Position)
		if err != nil {
			return TemplateFolder{}, fmt.Errorf("save template folder: %w", err)
		}
		return folder, nil
	}

	err := t.db.QueryRowContext(ctx, `
		WITH RECURSIVE ancestors(id) AS (
			SELECT NULLIF(?, 0)
			UNION
			SELECT parent_id FROM template_folders JOIN ancestors USING (id)
			WHERE parent_id IS NOT NULL
		)
		UPDATE template_folders SET parent_id = NULLIF(?, 0), name = ?
		WHERE id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
		RETURNING id, position`,
		folder.ParentID, folder.ParentID, folder.Name, folder.ID,
	).Scan(&folder.ID, &folder.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return TemplateFolder{}, errors.New("分组目录不存在，或目标上级目录位于当前目录内")
	}
	if err != nil {
		return TemplateFolder{}, fmt.Errorf("update template folder: %w", err)
	}
	return folder, nil
}

// DeleteFolder moves its direct child folders and templates to the parent directory and removes the folder atomically.
func (t *Templates) DeleteFolder(ctx context.Context, id int64) error {
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin delete template folder: %w", err)
	}
	defer tx.Rollback()

	var parentID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT parent_id FROM template_folders WHERE id = ?`, id).Scan(&parentID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("read template folder parent: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE template_folders SET parent_id = ? WHERE parent_id = ?`,
		parentID, id,
	); err != nil {
		return fmt.Errorf("move child template folders: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE publish_templates SET folder_id = ? WHERE folder_id = ?`,
		parentID, id,
	); err != nil {
		return fmt.Errorf("move child publish templates: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM template_folders WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete template folder: %w", err)
	}
	return tx.Commit()
}

// Reorder moves a template folder or template entry into targetParentId and updates sibling positions.
func (t *Templates) Reorder(ctx context.Context, req ReorderNodeRequest) error {
	if req.ID <= 0 {
		return errors.New("无效的排序节点")
	}
	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin template reorder tx: %w", err)
	}
	defer tx.Rollback()

	switch req.Kind {
	case "folder":
		var movedID int64
		err := tx.QueryRowContext(ctx, `
			WITH RECURSIVE ancestors(id) AS (
				SELECT NULLIF(?, 0)
				UNION
				SELECT parent_id FROM template_folders JOIN ancestors USING (id) WHERE parent_id IS NOT NULL
			)
			UPDATE template_folders SET parent_id = NULLIF(?, 0)
			WHERE id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
			RETURNING id`,
			req.TargetParentID, req.TargetParentID, req.ID,
		).Scan(&movedID)
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("分组目录不存在，或目标上级目录位于当前目录内")
		}
		if err != nil {
			return fmt.Errorf("move template folder: %w", err)
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM template_folders
			WHERE COALESCE(parent_id, 0) = ?
			ORDER BY position, name COLLATE NOCASE, id`, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list template folder siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan template folder siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "template_folders", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	case "entry":
		if req.TargetParentID != 0 {
			if err := ensureTemplateFolderExists(ctx, tx, req.TargetParentID); err != nil {
				return err
			}
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE publish_templates SET folder_id = NULLIF(?, 0) WHERE id = ?`,
			req.TargetParentID, req.ID,
		)
		if err != nil {
			return fmt.Errorf("move publish template: %w", err)
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			return errors.New("发布模板已不存在")
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM publish_templates
			WHERE COALESCE(folder_id, 0) = ?
			ORDER BY position, name COLLATE NOCASE, id`, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list publish template siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan publish template siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "publish_templates", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	default:
		return errors.New("不支持的节点类型")
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit template reorder: %w", err)
	}
	return nil
}

// MoveToFolder moves the selected templates into targetFolderID (or 0 for ungrouped root).
func (t *Templates) MoveToFolder(ctx context.Context, req MoveTemplatesRequest) (int, error) {
	uniqueIDs := normalizeUniquePositiveIDs(req.TemplateIDs)
	if len(uniqueIDs) == 0 {
		return 0, nil
	}
	if req.TargetFolderID < 0 {
		req.TargetFolderID = 0
	}
	if err := ensureTemplateFolderExists(ctx, t.db, req.TargetFolderID); err != nil {
		return 0, err
	}

	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin move templates: %w", err)
	}
	defer tx.Rollback()

	var nextPos int
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(position) + 1, 0) FROM publish_templates WHERE COALESCE(folder_id, 0) = ?`,
		req.TargetFolderID,
	).Scan(&nextPos); err != nil {
		return 0, fmt.Errorf("read next template position: %w", err)
	}

	nowMs := time.Now().UnixMilli()
	moved := 0
	for _, id := range uniqueIDs {
		res, err := tx.ExecContext(ctx, `
			UPDATE publish_templates
			SET folder_id = NULLIF(?, 0), position = ?, updated_at = ?
			WHERE id = ?`,
			req.TargetFolderID, nextPos, nowMs, id,
		)
		if err != nil {
			return 0, fmt.Errorf("move publish template: %w", err)
		}
		if rowsAffected, err := res.RowsAffected(); err == nil && rowsAffected > 0 {
			moved += int(rowsAffected)
			nextPos++
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit move templates: %w", err)
	}
	return moved, nil
}

// ExportBundle serializes all templates (or only templateIDs and their ancestor folders) as JSON.
func (t *Templates) ExportBundle(ctx context.Context, templateIDs []int64) (string, error) {
	tx, err := t.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return "", fmt.Errorf("begin export templates tx: %w", err)
	}
	defer tx.Rollback()

	allFolders, err := listTemplateFolders(ctx, tx)
	if err != nil {
		return "", err
	}
	allTemplates, err := listPublishTemplates(ctx, tx)
	if err != nil {
		return "", err
	}

	exportedFolders := allFolders
	exportedTemplates := allTemplates
	filterIDs := normalizeUniquePositiveIDs(templateIDs)
	if len(filterIDs) > 0 {
		wantedTpl := make(map[int64]bool, len(filterIDs))
		for _, id := range filterIDs {
			wantedTpl[id] = true
		}
		exportedTemplates = make([]PublishTemplate, 0, len(filterIDs))
		neededFolders := make(map[int64]bool)
		folderByID := make(map[int64]TemplateFolder, len(allFolders))
		for _, folder := range allFolders {
			folderByID[folder.ID] = folder
		}
		for _, tpl := range allTemplates {
			if !wantedTpl[tpl.ID] {
				continue
			}
			exportedTemplates = append(exportedTemplates, tpl)
			curr := tpl.FolderID
			for curr != 0 && !neededFolders[curr] {
				neededFolders[curr] = true
				f, ok := folderByID[curr]
				if !ok {
					break
				}
				curr = f.ParentID
			}
		}
		exportedFolders = make([]TemplateFolder, 0, len(neededFolders))
		for _, folder := range allFolders {
			if neededFolders[folder.ID] {
				exportedFolders = append(exportedFolders, folder)
			}
		}
	}

	bundle := templateExportBundle{
		Kind:          "mqtt-pilot-templates",
		SchemaVersion: 1,
		ExportedAt:    time.Now().UTC().Format(time.RFC3339),
		Folders:       exportedFolders,
		Templates:     exportedTemplates,
	}
	encoded, err := json.MarshalIndent(bundle, "", "  ")
	if err != nil {
		return "", fmt.Errorf("encode template bundle: %w", err)
	}
	return string(encoded), nil
}

// ImportBundle imports publish templates and grouping folders from JSON into targetFolderID.
func (t *Templates) ImportBundle(ctx context.Context, targetFolderID int64, rawJSON string) (TemplateImportResult, error) {
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return TemplateImportResult{}, errors.New("导入文件内容为空")
	}
	if targetFolderID < 0 {
		targetFolderID = 0
	}

	var folders []TemplateFolder
	var templates []PublishTemplate
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &templates); err != nil {
			return TemplateImportResult{}, errors.New("导入文件不是有效的 JSON 模板数组")
		}
	} else {
		var bundle templateImportBundle
		if err := json.Unmarshal([]byte(trimmed), &bundle); err != nil {
			return TemplateImportResult{}, errors.New("导入文件不是有效的 JSON 格式")
		}
		if bundle.SchemaVersion != 0 && bundle.SchemaVersion != 1 {
			return TemplateImportResult{}, fmt.Errorf("不支持的模板备份版本: %d", bundle.SchemaVersion)
		}
		folders = bundle.Folders
		if len(folders) == 0 && len(bundle.TemplateFolders) > 0 {
			folders = bundle.TemplateFolders
		}
		templates = bundle.Templates
		if len(templates) == 0 && len(bundle.PublishTemplates) > 0 {
			templates = bundle.PublishTemplates
		}
	}

	tx, err := t.db.BeginTx(ctx, nil)
	if err != nil {
		return TemplateImportResult{}, fmt.Errorf("begin import templates tx: %w", err)
	}
	defer tx.Rollback()

	if targetFolderID != 0 {
		if err := ensureTemplateFolderExists(ctx, tx, targetFolderID); err != nil {
			return TemplateImportResult{}, err
		}
	}

	var result TemplateImportResult
	folderMap := make(map[int64]int64, len(folders))
	pendingFolders := append([]TemplateFolder(nil), folders...)
	for len(pendingFolders) > 0 {
		progressed := false
		next := make([]TemplateFolder, 0, len(pendingFolders))
		for _, folder := range pendingFolders {
			name := strings.TrimSpace(folder.Name)
			if name == "" {
				continue
			}
			destParentID := targetFolderID
			if folder.ParentID != 0 {
				mapped, ok := folderMap[folder.ParentID]
				if !ok {
					next = append(next, folder)
					continue
				}
				destParentID = mapped
			}
			newID, createdCount, err := findOrCreateTemplateFolderPath(ctx, tx, destParentID, []string{name})
			if err != nil {
				return TemplateImportResult{}, err
			}
			folderMap[folder.ID] = newID
			result.Folders += createdCount
			progressed = true
		}
		if !progressed {
			for _, folder := range next {
				name := strings.TrimSpace(folder.Name)
				if name == "" {
					continue
				}
				newID, createdCount, err := findOrCreateTemplateFolderPath(ctx, tx, targetFolderID, []string{name})
				if err != nil {
					return TemplateImportResult{}, err
				}
				folderMap[folder.ID] = newID
				result.Folders += createdCount
			}
			break
		}
		pendingFolders = next
	}

	nowMs := time.Now().UnixMilli()
	for _, tpl := range templates {
		name := strings.TrimSpace(tpl.Name)
		topic := strings.TrimSpace(tpl.Topic)
		if name == "" || topic == "" {
			continue
		}
		qos := tpl.QoS
		if qos < 0 || qos > 2 {
			qos = 0
		}
		destFolderID := targetFolderID
		if tpl.FolderID != 0 {
			if mapped, ok := folderMap[tpl.FolderID]; ok {
				destFolderID = mapped
			}
		}
		normProps, err := normalizeWorkspaceProperties(tpl.Properties)
		if err != nil {
			normProps = nil
		}
		propsJSON := encodePropertiesJSON(normProps)
		updatedAt := tpl.UpdatedAt
		if updatedAt <= 0 {
			updatedAt = nowMs
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO publish_templates (folder_id, name, topic, payload, qos, retained, format, properties_json, position, updated_at)
			VALUES (
				NULLIF(?, 0),
				?,
				?,
				?,
				?,
				?,
				?,
				?,
				COALESCE((SELECT MAX(position) + 1 FROM publish_templates WHERE COALESCE(folder_id, 0) = ?), 0),
				?
			)`,
			destFolderID,
			name,
			topic,
			tpl.Payload,
			qos,
			boolToInt(tpl.Retained),
			normalizeTemplateFormat(tpl.Format),
			propsJSON,
			destFolderID,
			updatedAt,
		); err != nil {
			return TemplateImportResult{}, fmt.Errorf("import publish template: %w", err)
		}
		result.Templates++
	}

	if err := tx.Commit(); err != nil {
		return TemplateImportResult{}, fmt.Errorf("commit import templates: %w", err)
	}
	return result, nil
}
