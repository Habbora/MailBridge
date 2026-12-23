CREATE TABLE IF NOT EXISTS tenants(
 id uuid PRIMARY KEY, name text NOT NULL, admin text UNIQUE NOT NULL, key_check text NOT NULL
);
CREATE TABLE IF NOT EXISTS mailboxes(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id), address text NOT NULL, payload text NOT NULL,
 UNIQUE(tenant,address)
);
CREATE TABLE IF NOT EXISTS agents(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id), digest text UNIQUE NOT NULL, payload text NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id), payload text NOT NULL
);
CREATE TABLE IF NOT EXISTS temporary_attachments(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 scope_hash text NOT NULL, expires bigint NOT NULL, size_bytes integer NOT NULL,
 metadata text NOT NULL, payload text NOT NULL
);
CREATE INDEX IF NOT EXISTS temporary_attachments_expiry ON temporary_attachments(expires);
CREATE INDEX IF NOT EXISTS temporary_attachments_tenant ON temporary_attachments(tenant);
CREATE TABLE IF NOT EXISTS proposal_receipts(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 payload text NOT NULL, created bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS proposal_receipts_created ON proposal_receipts(created);
CREATE TABLE IF NOT EXISTS audit(
 seq bigserial PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id), payload text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_tenant ON audit(tenant,seq DESC);
ALTER TABLE audit ADD COLUMN IF NOT EXISTS owner_id uuid;
ALTER TABLE audit ADD COLUMN IF NOT EXISTS is_send boolean NOT NULL DEFAULT false;
ALTER TABLE audit ADD COLUMN IF NOT EXISTS tracking_box uuid;
ALTER TABLE audit ADD COLUMN IF NOT EXISTS open_digest text;
CREATE INDEX IF NOT EXISTS audit_tracking ON audit(tenant,tracking_box) WHERE tracking_box IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS audit_opens ON audit(open_digest) WHERE open_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_owner ON audit(tenant,owner_id,seq DESC);
CREATE INDEX IF NOT EXISTS agents_tenant ON agents(tenant);
CREATE INDEX IF NOT EXISTS drafts_tenant ON drafts(tenant);
CREATE TABLE IF NOT EXISTS panel_users(
 id uuid PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id),
 email text UNIQUE NOT NULL, password text NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','operator')),
 active boolean NOT NULL DEFAULT true, revision uuid NOT NULL
);
CREATE INDEX IF NOT EXISTS panel_users_tenant ON panel_users(tenant);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS templates text;
CREATE TABLE IF NOT EXISTS mail_alerts(
 seq bigserial PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id),
 mailbox uuid NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
 validity text NOT NULL, uid bigint NOT NULL, payload text NOT NULL,
 UNIQUE(mailbox,validity,uid)
);
CREATE INDEX IF NOT EXISTS mail_alerts_lookup ON mail_alerts(tenant, mailbox, seq DESC);
CREATE TABLE IF NOT EXISTS connection_attempts(
 seq bigserial PRIMARY KEY, tenant uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL, payload text NOT NULL
);
CREATE INDEX IF NOT EXISTS connection_attempts_owner ON connection_attempts(tenant, owner_id, seq DESC);
