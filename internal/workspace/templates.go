package workspace

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// PublishTemplate stores a reusable MQTT publish preset scoped to one saved connection.
type PublishTemplate struct {
	ID           int64  `json:"id"`
	ConnectionID int64  `json:"connectionId"`
	Name         string `json:"name"`
	Topic        string `json:"topic"`
	Payload      string `json:"payload"`
	QoS          int    `json:"qos"`
	Retained     bool   `json:"retained"`
	Format       string `json:"format"`
	UpdatedAt    int64  `json:"updatedAt"`
}

// Templates manages persisted publish templates in SQLite.
type Templates struct {
	db *sql.DB
}

// NewTemplates creates the publish template service backed by SQLite.
func NewTemplates(db *sql.DB) *Templates {
	return &Templates{db: db}
}

func normalizeTemplateFormat(format string) string {
	if strings.TrimSpace(strings.ToLower(format)) == "plaintext" {
		return "plaintext"
	}
	return "json"
}

func listPublishTemplates(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, connectionID int64) ([]PublishTemplate, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, connection_id, name, topic, payload, qos, retained, format, updated_at
		FROM publish_templates
		WHERE connection_id = ?
		ORDER BY updated_at DESC, id DESC`, connectionID)
	if err != nil {
		return nil, fmt.Errorf("list publish templates: %w", err)
	}
	defer rows.Close()

	items := []PublishTemplate{}
	for rows.Next() {
		var tpl PublishTemplate
		var retainedInt int
		if err := rows.Scan(
			&tpl.ID,
			&tpl.ConnectionID,
			&tpl.Name,
			&tpl.Topic,
			&tpl.Payload,
			&tpl.QoS,
			&retainedInt,
			&tpl.Format,
			&tpl.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan publish template: %w", err)
		}
		tpl.Retained = retainedInt != 0
		tpl.Format = normalizeTemplateFormat(tpl.Format)
		items = append(items, tpl)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// List returns all saved publish templates for connectionID ordered most recently updated first.
func (t *Templates) List(ctx context.Context, connectionID int64) ([]PublishTemplate, error) {
	if connectionID <= 0 {
		return []PublishTemplate{}, nil
	}
	return listPublishTemplates(ctx, t.db, connectionID)
}

// Save creates or updates a publish template scoped to its connection.
func (t *Templates) Save(ctx context.Context, tpl PublishTemplate) (PublishTemplate, error) {
	if tpl.ConnectionID <= 0 {
		return PublishTemplate{}, errors.New("请先选择一个有效连接")
	}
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
	tpl.UpdatedAt = time.Now().UnixMilli()

	var statement string
	var args []any
	if tpl.ID == 0 {
		statement = `
			INSERT INTO publish_templates (connection_id, name, topic, payload, qos, retained, format, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			RETURNING id`
		args = []any{
			tpl.ConnectionID,
			tpl.Name,
			tpl.Topic,
			tpl.Payload,
			tpl.QoS,
			boolToInt(tpl.Retained),
			tpl.Format,
			tpl.UpdatedAt,
		}
	} else {
		statement = `
			UPDATE publish_templates
			SET name = ?, topic = ?, payload = ?, qos = ?, retained = ?, format = ?, updated_at = ?
			WHERE connection_id = ? AND id = ?
			RETURNING id`
		args = []any{
			tpl.Name,
			tpl.Topic,
			tpl.Payload,
			tpl.QoS,
			boolToInt(tpl.Retained),
			tpl.Format,
			tpl.UpdatedAt,
			tpl.ConnectionID,
			tpl.ID,
		}
	}

	if err := t.db.QueryRowContext(ctx, statement, args...).Scan(&tpl.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PublishTemplate{}, errors.New("发布模板已不存在")
		}
		return PublishTemplate{}, fmt.Errorf("save publish template: %w", err)
	}
	return tpl, nil
}

// Delete removes one publish template belonging to connectionID.
func (t *Templates) Delete(ctx context.Context, connectionID, id int64) error {
	if _, err := t.db.ExecContext(ctx, `
		DELETE FROM publish_templates WHERE connection_id = ? AND id = ?`,
		connectionID, id,
	); err != nil {
		return fmt.Errorf("delete publish template: %w", err)
	}
	return nil
}
