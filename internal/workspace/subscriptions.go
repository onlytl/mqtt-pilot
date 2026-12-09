package workspace

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"mqtt-pilot/internal/mqttclient"
)

// TopicFolder is a directory within one saved connection's subscription tree.
type TopicFolder struct {
	ID           int64  `json:"id"`
	ConnectionID int64  `json:"connectionId"`
	ParentID     int64  `json:"parentId"`
	Name         string `json:"name"`
	Position     int    `json:"position"`
}

// Subscription stores a topic filter, QoS, MQTT 5.0 subscription options, alias, enabled state, color tag, and sort position.
type Subscription struct {
	ID                int64  `json:"id"`
	ConnectionID      int64  `json:"connectionId"`
	FolderID          int64  `json:"folderId"`
	TopicFilter       string `json:"topicFilter"`
	QoS               int    `json:"qos"`
	NoLocal           bool   `json:"noLocal"`
	RetainAsPublished bool   `json:"retainAsPublished"`
	RetainHandling    int    `json:"retainHandling"`
	Alias             string `json:"alias"`
	Enabled           bool   `json:"enabled"`
	Color             string `json:"color"`
	Position          int    `json:"position"`
}

func normalizeSubscriptionColor(color string) string {
	switch strings.ToLower(strings.TrimSpace(color)) {
	case "blue", "green", "orange", "red", "purple", "teal", "yellow", "pink":
		return strings.ToLower(strings.TrimSpace(color))
	default:
		return ""
	}
}

// SubscriptionCatalog is a consistent snapshot of one connection's subscription tree.
type SubscriptionCatalog struct {
	Folders       []TopicFolder  `json:"folders"`
	Subscriptions []Subscription `json:"subscriptions"`
}

// Subscriptions is the MyGo service for local subscription settings.
type Subscriptions struct {
	db *sql.DB
	rt *MQTT
}

// NewSubscriptions creates a subscription service for an open database.
func NewSubscriptions(db *sql.DB) *Subscriptions {
	return &Subscriptions{db: db}
}

// SetRuntime attaches a live MQTT runtime so subscription edits sync with active sessions.
func (s *Subscriptions) SetRuntime(rt *MQTT) {
	s.rt = rt
}

// List returns the folders and subscriptions owned by the selected connection.
func (s *Subscriptions) List(ctx context.Context, connectionID int64) (SubscriptionCatalog, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return SubscriptionCatalog{}, fmt.Errorf("read subscription catalog: %w", err)
	}
	defer tx.Rollback()

	folders, err := listTopicFolders(ctx, tx, connectionID)
	if err != nil {
		return SubscriptionCatalog{}, fmt.Errorf("read topic folders: %w", err)
	}
	subscriptions, err := listSubscriptions(ctx, tx, connectionID)
	if err != nil {
		return SubscriptionCatalog{}, fmt.Errorf("read subscriptions: %w", err)
	}
	return SubscriptionCatalog{Folders: folders, Subscriptions: subscriptions}, nil
}

func listTopicFolders(ctx context.Context, tx *sql.Tx, connectionID int64) ([]TopicFolder, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(parent_id, 0), name, position FROM topic_folders
		WHERE connection_id = ? ORDER BY position, name COLLATE NOCASE, id`, connectionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	folders := []TopicFolder{}
	for rows.Next() {
		folder := TopicFolder{ConnectionID: connectionID}
		if err := rows.Scan(&folder.ID, &folder.ParentID, &folder.Name, &folder.Position); err != nil {
			return nil, err
		}
		folders = append(folders, folder)
	}
	return folders, rows.Err()
}

func listSubscriptions(ctx context.Context, tx *sql.Tx, connectionID int64) ([]Subscription, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(folder_id, 0), topic_filter, qos,
		       no_local, retain_as_published, retain_handling,
		       alias, enabled, color, position FROM subscriptions
		WHERE connection_id = ? ORDER BY position, topic_filter COLLATE NOCASE, id`, connectionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	subscriptions := []Subscription{}
	for rows.Next() {
		subscription := Subscription{ConnectionID: connectionID}
		var enabledInt, noLocalInt, rapInt int
		if err := rows.Scan(
			&subscription.ID,
			&subscription.FolderID,
			&subscription.TopicFilter,
			&subscription.QoS,
			&noLocalInt,
			&rapInt,
			&subscription.RetainHandling,
			&subscription.Alias,
			&enabledInt,
			&subscription.Color,
			&subscription.Position,
		); err != nil {
			return nil, err
		}
		subscription.Enabled = enabledInt != 0
		subscription.NoLocal = noLocalInt != 0
		subscription.RetainAsPublished = rapInt != 0
		subscriptions = append(subscriptions, subscription)
	}
	return subscriptions, rows.Err()
}

// SaveFolder creates or updates a subscription directory within its connection.
func (s *Subscriptions) SaveFolder(ctx context.Context, folder TopicFolder) (TopicFolder, error) {
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.Name == "" {
		return TopicFolder{}, errors.New("请输入目录名称")
	}
	if folder.ID == 0 {
		err := s.db.QueryRowContext(ctx, `
			INSERT INTO topic_folders (connection_id, parent_id, name, position)
			VALUES (
				?,
				NULLIF(?, 0),
				?,
				COALESCE((SELECT MAX(position) + 1 FROM topic_folders WHERE connection_id = ? AND COALESCE(parent_id, 0) = ?), 0)
			)
			RETURNING id, position`,
			folder.ConnectionID, folder.ParentID, folder.Name, folder.ConnectionID, folder.ParentID).Scan(&folder.ID, &folder.Position)
		if err != nil {
			return TopicFolder{}, fmt.Errorf("save topic folder: %w", err)
		}
		return folder, nil
	}

	// Check ancestors atomically with the move. The composite foreign key also
	// ensures that the destination belongs to the same connection.
	err := s.db.QueryRowContext(ctx, `
		WITH RECURSIVE ancestors(id) AS (
			SELECT NULLIF(?, 0)
			UNION
			SELECT parent_id FROM topic_folders JOIN ancestors USING (id)
			WHERE connection_id = ? AND parent_id IS NOT NULL
		)
		UPDATE topic_folders SET parent_id = NULLIF(?, 0), name = ?
		WHERE connection_id = ? AND id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
		RETURNING id, position`, folder.ParentID, folder.ConnectionID, folder.ParentID, folder.Name, folder.ConnectionID, folder.ID).Scan(&folder.ID, &folder.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return TopicFolder{}, errors.New("目录不存在，或目标目录位于当前目录内")
	}
	if err != nil {
		return TopicFolder{}, fmt.Errorf("update topic folder: %w", err)
	}
	return folder, nil
}

// SaveSubscription creates or updates a local subscription configuration.
func (s *Subscriptions) SaveSubscription(ctx context.Context, subscription Subscription) (Subscription, error) {
	subscription.TopicFilter = strings.TrimSpace(subscription.TopicFilter)
	subscription.Alias = strings.TrimSpace(subscription.Alias)
	subscription.Color = normalizeSubscriptionColor(subscription.Color)
	if err := validateTopicFilter(subscription.TopicFilter); err != nil {
		return Subscription{}, err
	}
	if subscription.QoS < 0 || subscription.QoS > 2 {
		return Subscription{}, errors.New("请选择 QoS 0、1 或 2")
	}
	if subscription.RetainHandling < 0 || subscription.RetainHandling > 2 {
		subscription.RetainHandling = 0
	}

	var oldFilter string
	if subscription.ID != 0 {
		_ = s.db.QueryRowContext(ctx, `
			SELECT topic_filter FROM subscriptions WHERE connection_id = ? AND id = ?`,
			subscription.ConnectionID, subscription.ID).Scan(&oldFilter)
	}

	statement := `INSERT INTO subscriptions (folder_id, topic_filter, qos, no_local, retain_as_published, retain_handling, alias, enabled, color, connection_id, position)
		VALUES (
			NULLIF(?, 0), ?, ?, ?, ?, ?, ?, ?, ?, ?,
			COALESCE((SELECT MAX(position) + 1 FROM subscriptions WHERE connection_id = ? AND COALESCE(folder_id, 0) = ?), 0)
		) RETURNING id, position`
	args := []any{
		subscription.FolderID,
		subscription.TopicFilter,
		subscription.QoS,
		boolToInt(subscription.NoLocal),
		boolToInt(subscription.RetainAsPublished),
		subscription.RetainHandling,
		subscription.Alias,
		boolToInt(subscription.Enabled),
		subscription.Color,
		subscription.ConnectionID,
		subscription.ConnectionID,
		subscription.FolderID,
	}
	if subscription.ID != 0 {
		statement = `UPDATE subscriptions SET folder_id = NULLIF(?, 0), topic_filter = ?, qos = ?, no_local = ?, retain_as_published = ?, retain_handling = ?, alias = ?, enabled = ?, color = ?
			WHERE connection_id = ? AND id = ? RETURNING id, position`
		args = []any{
			subscription.FolderID,
			subscription.TopicFilter,
			subscription.QoS,
			boolToInt(subscription.NoLocal),
			boolToInt(subscription.RetainAsPublished),
			subscription.RetainHandling,
			subscription.Alias,
			boolToInt(subscription.Enabled),
			subscription.Color,
			subscription.ConnectionID,
			subscription.ID,
		}
	}
	if err := s.db.QueryRowContext(ctx, statement, args...).Scan(&subscription.ID, &subscription.Position); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Subscription{}, errors.New("订阅已不存在")
		}
		return Subscription{}, fmt.Errorf("save subscription: %w", err)
	}

	if s.rt != nil {
		if subscription.Enabled {
			if err := s.rt.syncSubscriptionSpec(ctx, subscription.ConnectionID, oldFilter, toClientSubSpec(subscription)); err != nil {
				return Subscription{}, err
			}
		} else {
			if oldFilter != "" {
				if err := s.rt.RemoveSubscription(ctx, subscription.ConnectionID, oldFilter); err != nil {
					return Subscription{}, err
				}
			}
			if subscription.TopicFilter != oldFilter {
				if err := s.rt.RemoveSubscription(ctx, subscription.ConnectionID, subscription.TopicFilter); err != nil {
					return Subscription{}, err
				}
			}
		}
	}
	return subscription, nil
}

// SetSubscriptionEnabled enables or disables a subscription and syncs with any live MQTT session.
func (s *Subscriptions) SetSubscriptionEnabled(ctx context.Context, connectionID, id int64, enabled bool) (Subscription, error) {
	sub := Subscription{ConnectionID: connectionID}
	var enabledInt, noLocalInt, rapInt int
	err := s.db.QueryRowContext(ctx, `
		UPDATE subscriptions SET enabled = ?
		WHERE connection_id = ? AND id = ?
		RETURNING id, COALESCE(folder_id, 0), topic_filter, qos, no_local, retain_as_published, retain_handling, alias, enabled, color, position`,
		boolToInt(enabled), connectionID, id,
	).Scan(&sub.ID, &sub.FolderID, &sub.TopicFilter, &sub.QoS, &noLocalInt, &rapInt, &sub.RetainHandling, &sub.Alias, &enabledInt, &sub.Color, &sub.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return Subscription{}, errors.New("订阅已不存在")
	}
	if err != nil {
		return Subscription{}, fmt.Errorf("update subscription enabled state: %w", err)
	}
	sub.Enabled = enabledInt != 0
	sub.NoLocal = noLocalInt != 0
	sub.RetainAsPublished = rapInt != 0

	if s.rt != nil {
		if sub.Enabled {
			if err := s.rt.syncSubscriptionSpec(ctx, connectionID, "", toClientSubSpec(sub)); err != nil {
				return Subscription{}, err
			}
		} else {
			if err := s.rt.RemoveSubscription(ctx, connectionID, sub.TopicFilter); err != nil {
				return Subscription{}, err
			}
		}
	}
	return sub, nil
}

// SetAllSubscriptionsEnabled atomically enables or disables all subscriptions for connectionID and syncs live MQTT sessions.
func (s *Subscriptions) SetAllSubscriptionsEnabled(ctx context.Context, connectionID int64, enabled bool) (int, error) {
	if connectionID <= 0 {
		return 0, errors.New("无效的连接")
	}
	targetInt := boolToInt(enabled)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin batch toggle subscriptions tx: %w", err)
	}
	defer tx.Rollback()

	rows, err := tx.QueryContext(ctx, `
		UPDATE subscriptions SET enabled = ?
		WHERE connection_id = ? AND enabled != ?
		RETURNING topic_filter, qos, no_local, retain_as_published, retain_handling`,
		targetInt, connectionID, targetInt,
	)
	if err != nil {
		return 0, fmt.Errorf("batch update subscriptions enabled state: %w", err)
	}

	var toggled []Subscription
	for rows.Next() {
		var item Subscription
		var noLocalInt, rapInt int
		if scanErr := rows.Scan(&item.TopicFilter, &item.QoS, &noLocalInt, &rapInt, &item.RetainHandling); scanErr != nil {
			rows.Close()
			return 0, fmt.Errorf("scan toggled subscription: %w", scanErr)
		}
		item.NoLocal = noLocalInt != 0
		item.RetainAsPublished = rapInt != 0
		toggled = append(toggled, item)
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit batch toggle subscriptions: %w", err)
	}

	if s.rt != nil {
		for _, item := range toggled {
			if enabled {
				if err := s.rt.syncSubscriptionSpec(ctx, connectionID, "", toClientSubSpec(item)); err != nil {
					return len(toggled), err
				}
			} else {
				if err := s.rt.RemoveSubscription(ctx, connectionID, item.TopicFilter); err != nil {
					return len(toggled), err
				}
			}
		}
	}
	return len(toggled), nil
}

func toClientSubSpec(sub Subscription) mqttclient.SubscriptionSpec {
	rh := sub.RetainHandling
	if rh < 0 || rh > 2 {
		rh = 0
	}
	return mqttclient.SubscriptionSpec{
		TopicFilter:       sub.TopicFilter,
		QoS:               byte(sub.QoS),
		NoLocal:           sub.NoLocal,
		RetainAsPublished: sub.RetainAsPublished,
		RetainHandling:    byte(rh),
	}
}

// SetSubscriptionColor updates the visual color tag on one saved subscription.
func (s *Subscriptions) SetSubscriptionColor(ctx context.Context, connectionID, id int64, color string) (Subscription, error) {
	normalized := normalizeSubscriptionColor(color)
	sub := Subscription{ConnectionID: connectionID}
	var enabledInt, noLocalInt, rapInt int
	err := s.db.QueryRowContext(ctx, `
		UPDATE subscriptions SET color = ?
		WHERE connection_id = ? AND id = ?
		RETURNING id, COALESCE(folder_id, 0), topic_filter, qos, no_local, retain_as_published, retain_handling, alias, enabled, color, position`,
		normalized, connectionID, id,
	).Scan(&sub.ID, &sub.FolderID, &sub.TopicFilter, &sub.QoS, &noLocalInt, &rapInt, &sub.RetainHandling, &sub.Alias, &enabledInt, &sub.Color, &sub.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return Subscription{}, errors.New("订阅已不存在")
	}
	if err != nil {
		return Subscription{}, fmt.Errorf("update subscription color: %w", err)
	}
	sub.Enabled = enabledInt != 0
	sub.NoLocal = noLocalInt != 0
	sub.RetainAsPublished = rapInt != 0
	return sub, nil
}

// Reorder moves a topic folder or subscription within connectionID and updates sibling positions.
func (s *Subscriptions) Reorder(ctx context.Context, connectionID int64, req ReorderNodeRequest) error {
	if connectionID <= 0 || req.ID <= 0 {
		return errors.New("无效的排序节点")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin subscription reorder tx: %w", err)
	}
	defer tx.Rollback()

	switch req.Kind {
	case "folder":
		var movedID int64
		err := tx.QueryRowContext(ctx, `
			WITH RECURSIVE ancestors(id) AS (
				SELECT NULLIF(?, 0)
				UNION
				SELECT parent_id FROM topic_folders JOIN ancestors USING (id)
				WHERE connection_id = ? AND parent_id IS NOT NULL
			)
			UPDATE topic_folders SET parent_id = NULLIF(?, 0)
			WHERE connection_id = ? AND id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
			RETURNING id`,
			req.TargetParentID, connectionID, req.TargetParentID, connectionID, req.ID,
		).Scan(&movedID)
		if errors.Is(err, sql.ErrNoRows) {
			return errors.New("目录不存在，或目标目录位于当前目录内")
		}
		if err != nil {
			return fmt.Errorf("move topic folder: %w", err)
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM topic_folders
			WHERE connection_id = ? AND COALESCE(parent_id, 0) = ?
			ORDER BY position, name COLLATE NOCASE, id`, connectionID, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list topic folder siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan topic folder siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "topic_folders", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	case "entry":
		if req.TargetParentID != 0 {
			var exists int
			if err := tx.QueryRowContext(ctx, `
				SELECT 1 FROM topic_folders WHERE connection_id = ? AND id = ?`,
				connectionID, req.TargetParentID,
			).Scan(&exists); err != nil {
				if errors.Is(err, sql.ErrNoRows) {
					return errors.New("目标目录不存在")
				}
				return fmt.Errorf("verify target topic folder: %w", err)
			}
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE subscriptions SET folder_id = NULLIF(?, 0)
			WHERE connection_id = ? AND id = ?`,
			req.TargetParentID, connectionID, req.ID,
		)
		if err != nil {
			return fmt.Errorf("move subscription: %w", err)
		}
		affected, _ := res.RowsAffected()
		if affected == 0 {
			return errors.New("订阅已不存在")
		}

		rows, err := tx.QueryContext(ctx, `
			SELECT id FROM subscriptions
			WHERE connection_id = ? AND COALESCE(folder_id, 0) = ?
			ORDER BY position, topic_filter COLLATE NOCASE, id`, connectionID, req.TargetParentID)
		if err != nil {
			return fmt.Errorf("list subscription siblings: %w", err)
		}
		siblings, err := scanInt64List(rows)
		if err != nil {
			return fmt.Errorf("scan subscription siblings: %w", err)
		}
		if err := writeNormalizedPositions(ctx, tx, "subscriptions", mergeOrderedSiblingIDs(req.OrderedIDs, siblings)); err != nil {
			return err
		}

	default:
		return errors.New("不支持的节点类型")
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit subscription reorder: %w", err)
	}
	return nil
}

func validateTopicFilter(filter string) error {
	if filter == "" || len(filter) > 65_535 || !utf8.ValidString(filter) || strings.ContainsRune(filter, 0) {
		return errors.New("请输入有效的 MQTT 主题过滤器")
	}
	if shared, ok := strings.CutPrefix(filter, "$share/"); ok {
		group, topic, hasSeparator := strings.Cut(shared, "/")
		if !hasSeparator || group == "" || topic == "" || strings.ContainsAny(group, "+#") {
			return errors.New("共享订阅的格式应为 $share/组名/主题")
		}
		filter = topic
	}
	levels := strings.Split(filter, "/")
	for i, level := range levels {
		if strings.Contains(level, "+") && level != "+" || strings.Contains(level, "#") && (level != "#" || i != len(levels)-1) {
			return errors.New("通配符 + 和 # 必须独占一层，且 # 只能出现在末尾")
		}
	}
	return nil
}

// DeleteSubscription removes a local subscription configuration.
func (s *Subscriptions) DeleteSubscription(ctx context.Context, connectionID, id int64) error {
	var oldFilter string
	_ = s.db.QueryRowContext(ctx, `
		SELECT topic_filter FROM subscriptions WHERE connection_id = ? AND id = ?`,
		connectionID, id).Scan(&oldFilter)

	if _, err := s.db.ExecContext(ctx, `DELETE FROM subscriptions WHERE connection_id = ? AND id = ?`, connectionID, id); err != nil {
		return fmt.Errorf("delete subscription: %w", err)
	}
	if s.rt != nil && oldFilter != "" {
		if err := s.rt.RemoveSubscription(ctx, connectionID, oldFilter); err != nil {
			return err
		}
	}
	return nil
}

// DeleteFolder removes a subscription directory after moving its contents to the parent.
func (s *Subscriptions) DeleteFolder(ctx context.Context, connectionID, id int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("delete topic folder: %w", err)
	}
	defer tx.Rollback()
	var parentID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT parent_id FROM topic_folders WHERE connection_id = ? AND id = ?`, connectionID, id).Scan(&parentID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("read topic folder parent: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE topic_folders SET parent_id = ? WHERE connection_id = ? AND parent_id = ?`, parentID, connectionID, id); err != nil {
		return fmt.Errorf("move child topic folders: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE subscriptions SET folder_id = ? WHERE connection_id = ? AND folder_id = ?`, parentID, connectionID, id); err != nil {
		return fmt.Errorf("move subscriptions: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM topic_folders WHERE connection_id = ? AND id = ?`, connectionID, id); err != nil {
		return fmt.Errorf("delete topic folder: %w", err)
	}
	return tx.Commit()
}
