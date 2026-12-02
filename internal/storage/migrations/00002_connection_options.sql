-- +goose Up
ALTER TABLE connections ADD COLUMN port INTEGER NOT NULL DEFAULT 1883 CHECK (port BETWEEN 1 AND 65535);
ALTER TABLE connections ADD COLUMN auth_type TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none', 'basic', 'cert'));
ALTER TABLE connections ADD COLUMN password TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN ca_cert_path TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN client_cert_path TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN client_key_path TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN tls_enabled INTEGER NOT NULL DEFAULT 0 CHECK (tls_enabled IN (0, 1));
ALTER TABLE connections ADD COLUMN keep_alive INTEGER NOT NULL DEFAULT 60 CHECK (keep_alive >= 0);
ALTER TABLE connections ADD COLUMN connect_timeout INTEGER NOT NULL DEFAULT 10 CHECK (connect_timeout >= 1);
ALTER TABLE connections ADD COLUMN notes TEXT NOT NULL DEFAULT '';
