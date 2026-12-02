-- +goose Up
CREATE TABLE connection_folders (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES connection_folders(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    CHECK (parent_id <> id)
) STRICT;

CREATE TABLE connections (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER REFERENCES connection_folders(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    broker_url TEXT NOT NULL,
    client_id TEXT NOT NULL,
    protocol_version TEXT NOT NULL DEFAULT '5.0' CHECK (protocol_version IN ('5.0', '3.1.1')),
    username TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
) STRICT;

-- Scoped foreign keys keep each topic tree within its broker connection.
CREATE TABLE topic_folders (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    parent_id INTEGER,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (connection_id, id),
    CHECK (parent_id <> id),
    FOREIGN KEY (connection_id, parent_id) REFERENCES topic_folders(connection_id, id)
) STRICT;

CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    folder_id INTEGER,
    topic_filter TEXT NOT NULL CHECK (length(topic_filter) > 0),
    qos INTEGER NOT NULL DEFAULT 0 CHECK (qos BETWEEN 0 AND 2),
    position INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (connection_id, folder_id) REFERENCES topic_folders(connection_id, id)
) STRICT;

-- Store the original MQTT bytes so binary and JSON payloads both round-trip.
CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    topic TEXT NOT NULL CHECK (length(topic) > 0),
    payload BLOB NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('received', 'published')),
    qos INTEGER NOT NULL CHECK (qos BETWEEN 0 AND 2),
    retained INTEGER NOT NULL CHECK (retained IN (0, 1)),
    timestamp_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX connection_folders_order ON connection_folders(parent_id, position);
CREATE INDEX connections_order ON connections(folder_id, position);
CREATE INDEX topic_folders_order ON topic_folders(connection_id, parent_id, position);
CREATE INDEX subscriptions_order ON subscriptions(connection_id, folder_id, position);
CREATE INDEX messages_timeline ON messages(connection_id, timestamp_ms DESC, id DESC);
