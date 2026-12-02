-- +goose Up
ALTER TABLE connections ADD COLUMN auto_reconnect INTEGER NOT NULL DEFAULT 1 CHECK (auto_reconnect IN (0, 1));
ALTER TABLE connections ADD COLUMN reconnect_period INTEGER NOT NULL DEFAULT 4 CHECK (reconnect_period >= 1);
