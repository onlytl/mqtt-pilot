-- +goose Up
CREATE TABLE template_folders (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    parent_id INTEGER,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (connection_id, id),
    CHECK (parent_id <> id),
    FOREIGN KEY (connection_id, parent_id) REFERENCES template_folders(connection_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX template_folders_order ON template_folders(connection_id, parent_id, position);

ALTER TABLE publish_templates ADD COLUMN folder_id INTEGER REFERENCES template_folders(id) ON DELETE SET NULL;
ALTER TABLE publish_templates ADD COLUMN properties_json TEXT NOT NULL DEFAULT '';

CREATE INDEX publish_templates_folder ON publish_templates(connection_id, folder_id, updated_at DESC, id DESC);
