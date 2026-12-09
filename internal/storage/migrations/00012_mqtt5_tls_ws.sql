-- +goose Up
ALTER TABLE connections ADD COLUMN tls_insecure_skip_verify INTEGER NOT NULL DEFAULT 0 CHECK (tls_insecure_skip_verify IN (0, 1));
ALTER TABLE connections ADD COLUMN receive_maximum INTEGER NOT NULL DEFAULT 0 CHECK (receive_maximum BETWEEN 0 AND 65535);
ALTER TABLE connections ADD COLUMN connect_user_properties_json TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ws_headers_json TEXT NOT NULL DEFAULT '';

ALTER TABLE subscriptions ADD COLUMN no_local INTEGER NOT NULL DEFAULT 0 CHECK (no_local IN (0, 1));
ALTER TABLE subscriptions ADD COLUMN retain_as_published INTEGER NOT NULL DEFAULT 0 CHECK (retain_as_published IN (0, 1));
ALTER TABLE subscriptions ADD COLUMN retain_handling INTEGER NOT NULL DEFAULT 0 CHECK (retain_handling BETWEEN 0 AND 2);
