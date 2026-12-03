-- +goose Up
ALTER TABLE messages ADD COLUMN properties_json TEXT NOT NULL DEFAULT '';
