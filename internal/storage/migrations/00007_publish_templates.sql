-- +goose Up
CREATE TABLE publish_templates (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    topic TEXT NOT NULL CHECK (length(topic) > 0),
    payload TEXT NOT NULL DEFAULT '',
    qos INTEGER NOT NULL DEFAULT 0 CHECK (qos BETWEEN 0 AND 2),
    retained INTEGER NOT NULL DEFAULT 0 CHECK (retained IN (0, 1)),
    format TEXT NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'plaintext')),
    updated_at INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE INDEX publish_templates_connection ON publish_templates(connection_id, updated_at DESC, id DESC);
