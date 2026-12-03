-- +goose Up
ALTER TABLE subscriptions ADD COLUMN color TEXT NOT NULL DEFAULT '';
