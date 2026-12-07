-- +goose Up
CREATE TABLE template_folders_new (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES template_folders_new(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    CHECK (parent_id <> id)
) STRICT;

INSERT INTO template_folders_new (id, parent_id, name, position)
SELECT id, NULL, name, position FROM template_folders;

UPDATE template_folders_new
SET parent_id = (SELECT parent_id FROM template_folders WHERE template_folders.id = template_folders_new.id)
WHERE id IN (SELECT id FROM template_folders WHERE parent_id IS NOT NULL);

CREATE TABLE publish_templates_new (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER REFERENCES template_folders_new(id) ON DELETE SET NULL,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    topic TEXT NOT NULL CHECK (length(topic) > 0),
    payload TEXT NOT NULL DEFAULT '',
    qos INTEGER NOT NULL DEFAULT 0 CHECK (qos BETWEEN 0 AND 2),
    retained INTEGER NOT NULL DEFAULT 0 CHECK (retained IN (0, 1)),
    format TEXT NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'plaintext')),
    properties_json TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO publish_templates_new (id, folder_id, name, topic, payload, qos, retained, format, properties_json, position, updated_at)
SELECT id, folder_id, name, topic, payload, qos, retained, format, properties_json,
       ROW_NUMBER() OVER (PARTITION BY COALESCE(folder_id, 0) ORDER BY updated_at DESC, id DESC) - 1,
       updated_at
FROM publish_templates;

DROP TABLE publish_templates;
DROP TABLE template_folders;

ALTER TABLE template_folders_new RENAME TO template_folders;
ALTER TABLE publish_templates_new RENAME TO publish_templates;

CREATE INDEX template_folders_order ON template_folders(parent_id, position);
CREATE INDEX publish_templates_order ON publish_templates(folder_id, position, updated_at DESC, id DESC);
