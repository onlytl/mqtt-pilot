-- +goose Up
ALTER TABLE connections ADD COLUMN clean_start INTEGER NOT NULL DEFAULT 1 CHECK (clean_start IN (0, 1));
ALTER TABLE connections ADD COLUMN session_expiry_interval INTEGER NOT NULL DEFAULT 0 CHECK (session_expiry_interval >= 0);
ALTER TABLE connections ADD COLUMN will_enabled INTEGER NOT NULL DEFAULT 0 CHECK (will_enabled IN (0, 1));
ALTER TABLE connections ADD COLUMN will_topic TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN will_payload TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN will_qos INTEGER NOT NULL DEFAULT 0 CHECK (will_qos BETWEEN 0 AND 2);
ALTER TABLE connections ADD COLUMN will_retained INTEGER NOT NULL DEFAULT 0 CHECK (will_retained IN (0, 1));
ALTER TABLE connections ADD COLUMN will_delay_interval INTEGER NOT NULL DEFAULT 0 CHECK (will_delay_interval >= 0);
