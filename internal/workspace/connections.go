package workspace

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"mqtt-pilot/internal/mqttclient"
)

// ConnectionFolder is a directory in the connection tree. A zero ParentID denotes the root.
type ConnectionFolder struct {
	ID       int64  `json:"id"`
	ParentID int64  `json:"parentId"`
	Name     string `json:"name"`
}

// Connection stores a broker profile. A zero FolderID places it at the root.
type Connection struct {
	ID              int64  `json:"id"`
	FolderID        int64  `json:"folderId"`
	Name            string `json:"name"`
	BrokerURL       string `json:"brokerUrl"`
	ClientID        string `json:"clientId"`
	ProtocolVersion string `json:"protocolVersion"`
	Username        string `json:"username"`
}

// ConnectionCatalog is a consistent snapshot of the directories and broker profiles.
type ConnectionCatalog struct {
	Folders     []ConnectionFolder `json:"folders"`
	Connections []Connection       `json:"connections"`
}

// Connections is the MyGo service for the saved connection tree.
type Connections struct {
	db *sql.DB
}

// NewConnections creates the connection-management service for an open database.
func NewConnections(db *sql.DB) *Connections {
	return &Connections{db: db}
}

// List returns all saved directories and broker profiles.
func (s *Connections) List(ctx context.Context) (ConnectionCatalog, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read connection catalog: %w", err)
	}
	defer tx.Rollback()

	folders, err := listFolders(ctx, tx)
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read connection folders: %w", err)
	}
	connections, err := listConnections(ctx, tx)
	if err != nil {
		return ConnectionCatalog{}, fmt.Errorf("read saved connections: %w", err)
	}
	return ConnectionCatalog{Folders: folders, Connections: connections}, nil
}

func listFolders(ctx context.Context, tx *sql.Tx) ([]ConnectionFolder, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(parent_id, 0), name
		FROM connection_folders
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ConnectionFolder{}
	for rows.Next() {
		var item ConnectionFolder
		if err := rows.Scan(&item.ID, &item.ParentID, &item.Name); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func listConnections(ctx context.Context, tx *sql.Tx) ([]Connection, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, COALESCE(folder_id, 0), name, broker_url, client_id, protocol_version, username
		FROM connections
		ORDER BY position, name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Connection{}
	for rows.Next() {
		var item Connection
		if err := rows.Scan(&item.ID, &item.FolderID, &item.Name, &item.BrokerURL, &item.ClientID, &item.ProtocolVersion, &item.Username); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// SaveFolder creates a directory for a zero ID or updates an existing directory.
func (s *Connections) SaveFolder(ctx context.Context, folder ConnectionFolder) (ConnectionFolder, error) {
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.Name == "" {
		return ConnectionFolder{}, errors.New("请输入目录名称")
	}
	if folder.ID == 0 {
		err := s.db.QueryRowContext(ctx, `
			INSERT INTO connection_folders (parent_id, name) VALUES (NULLIF(?, 0), ?) RETURNING id`,
			folder.ParentID, folder.Name).Scan(&folder.ID)
		if err != nil {
			return ConnectionFolder{}, fmt.Errorf("save connection folder: %w", err)
		}
		return folder, nil
	}

	// Check the destination's ancestor chain in the same statement as the move.
	// UNION also terminates if existing data has an invalid cycle.
	err := s.db.QueryRowContext(ctx, `
		WITH RECURSIVE ancestors(id) AS (
			SELECT NULLIF(?, 0)
			UNION
			SELECT parent_id FROM connection_folders JOIN ancestors USING (id) WHERE parent_id IS NOT NULL
		)
		UPDATE connection_folders SET parent_id = NULLIF(?, 0), name = ?
		WHERE id = ? AND id NOT IN (SELECT id FROM ancestors WHERE id IS NOT NULL)
		RETURNING id`, folder.ParentID, folder.ParentID, folder.Name, folder.ID).Scan(&folder.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return ConnectionFolder{}, errors.New("目录不存在，或目标目录位于当前目录内")
	}
	if err != nil {
		return ConnectionFolder{}, fmt.Errorf("update connection folder: %w", err)
	}
	return folder, nil
}

// SaveConnection creates a profile for a zero ID or updates an existing profile.
func (s *Connections) SaveConnection(ctx context.Context, connection Connection) (Connection, error) {
	connection.Name = strings.TrimSpace(connection.Name)
	connection.BrokerURL = strings.TrimSpace(connection.BrokerURL)
	connection.ClientID = strings.TrimSpace(connection.ClientID)
	if connection.Name == "" {
		return Connection{}, errors.New("请输入连接名称")
	}
	if connection.ClientID == "" {
		// Stay within the MQTT 3.1.1 mandatory 23-character limit for generated IDs.
		connection.ClientID = "mqp" + strings.ToLower(rand.Text()[:18])
	}
	if err := validateBroker(connection); err != nil {
		return Connection{}, err
	}

	statement := `INSERT INTO connections (folder_id, name, broker_url, client_id, protocol_version, username)
		VALUES (NULLIF(?, 0), ?, ?, ?, ?, ?) RETURNING id`
	args := []any{connection.FolderID, connection.Name, connection.BrokerURL, connection.ClientID, connection.ProtocolVersion, connection.Username}
	if connection.ID != 0 {
		statement = `UPDATE connections SET folder_id = NULLIF(?, 0), name = ?, broker_url = ?, client_id = ?,
			protocol_version = ?, username = ? WHERE id = ? RETURNING id`
		args = append(args, connection.ID)
	}
	if err := s.db.QueryRowContext(ctx, statement, args...).Scan(&connection.ID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Connection{}, errors.New("连接已不存在")
		}
		return Connection{}, fmt.Errorf("save broker connection: %w", err)
	}
	return connection, nil
}

func validateBroker(connection Connection) error {
	options := mqttclient.Options{BrokerURL: connection.BrokerURL, ClientID: connection.ClientID, Username: connection.Username}
	var err error
	switch connection.ProtocolVersion {
	case "5.0":
		_, err = options.MQTT5()
	case "3.1.1":
		_, err = options.MQTT311()
	default:
		return errors.New("请选择 MQTT 5.0 或 3.1.1")
	}
	if err != nil {
		return errors.New("请输入有效的 Broker 地址，例如 mqtt://localhost:1883。用户名请单独填写")
	}
	return nil
}

// DeleteConnection deletes a saved profile and its associated local data.
func (s *Connections) DeleteConnection(ctx context.Context, id int64) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM connections WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete broker connection: %w", err)
	}
	return nil
}

// DeleteFolder moves its immediate contents to the parent and removes the directory atomically.
func (s *Connections) DeleteFolder(ctx context.Context, id int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("delete connection folder: %w", err)
	}
	defer tx.Rollback()

	var parentID sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT parent_id FROM connection_folders WHERE id = ?`, id).Scan(&parentID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil // A repeated deletion already reached the requested state.
		}
		return fmt.Errorf("read folder parent: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE connection_folders SET parent_id = ? WHERE parent_id = ?`, parentID, id); err != nil {
		return fmt.Errorf("move child folders: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE connections SET folder_id = ? WHERE folder_id = ?`, parentID, id); err != nil {
		return fmt.Errorf("move child connections: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM connection_folders WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete connection folder: %w", err)
	}
	return tx.Commit()
}
