-- Better Auth shares user UUIDs with panel_users. The existing table remains
-- authoritative for credentials, tenant membership, roles and revocation.
CREATE TABLE IF NOT EXISTS auth_identities (
 id uuid PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL,
 verified boolean NOT NULL DEFAULT false, has_password boolean NOT NULL DEFAULT true, image text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO auth_identities (id,email,name)
SELECT id,email,email FROM panel_users ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS auth_sessions (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth_identities(id) ON DELETE CASCADE,
 revision uuid NOT NULL, token text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
 ip_address text, user_agent text, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id,expires_at);
CREATE TABLE IF NOT EXISTS auth_accounts (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth_identities(id) ON DELETE CASCADE,
 provider_id text NOT NULL, account_id text NOT NULL,
 access_token text, refresh_token text, id_token text, access_expires_at timestamptz,
 refresh_expires_at timestamptz, scope text, password text,
 created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, UNIQUE(provider_id,account_id)
);
CREATE INDEX IF NOT EXISTS auth_accounts_user ON auth_accounts(user_id);
CREATE TABLE IF NOT EXISTS auth_verifications (
 id uuid PRIMARY KEY, identifier text NOT NULL, value text NOT NULL,
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_verifications_lookup ON auth_verifications(identifier);
CREATE TABLE IF NOT EXISTS auth_passkeys (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth_identities(id) ON DELETE CASCADE,
 credential_id text NOT NULL UNIQUE, public_key text NOT NULL, name text,
 counter bigint NOT NULL, device_type text NOT NULL, backed_up boolean NOT NULL,
 transports text, aaguid text, created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_passkeys_user ON auth_passkeys(user_id);
