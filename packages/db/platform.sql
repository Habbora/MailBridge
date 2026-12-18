CREATE TABLE IF NOT EXISTS platform_plans (
 id uuid PRIMARY KEY,
 name text NOT NULL,
 price_cents integer NOT NULL CHECK (price_cents >= 0),
 consultas integer NOT NULL CHECK (consultas >= 0),
 alteracoes integer NOT NULL CHECK (alteracoes >= 0),
 envios integer NOT NULL CHECK (envios >= 0)
);
INSERT INTO platform_plans(id,name,price_cents,consultas,alteracoes,envios)
 VALUES ('00000000-0000-4000-8000-000000000002','Gratuito',0,1000,100,50)
 ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS platform_subscriptions (
 tenant uuid NOT NULL REFERENCES tenants(id),
 subscriber uuid NOT NULL,
 plan uuid NOT NULL REFERENCES platform_plans(id),
 PRIMARY KEY(tenant, subscriber)
);
CREATE TABLE IF NOT EXISTS platform_monthly (
 tenant uuid NOT NULL, subscriber uuid NOT NULL, period text NOT NULL,
 category text NOT NULL CHECK (category in ('consultas','alteracoes','envios')),
 used integer NOT NULL DEFAULT 0,
 PRIMARY KEY(tenant,subscriber,period,category),
 FOREIGN KEY(tenant,subscriber) REFERENCES platform_subscriptions(tenant,subscriber)
);
CREATE TABLE IF NOT EXISTS platform_reservations (
 id uuid PRIMARY KEY, tenant uuid NOT NULL, subscriber uuid NOT NULL,
 period text NOT NULL, category text NOT NULL,
 expires timestamptz NOT NULL DEFAULT (now() + interval '1 hour')
);
CREATE INDEX IF NOT EXISTS platform_reservation_lookup ON platform_reservations(tenant,subscriber,period,category,expires);
CREATE TABLE IF NOT EXISTS platform_events (
 tenant uuid NOT NULL, mailbox uuid NOT NULL, day date NOT NULL,
 action text NOT NULL, ok boolean NOT NULL,
 total bigint NOT NULL DEFAULT 1,
 PRIMARY KEY(tenant,mailbox,day,action,ok)
);
CREATE INDEX IF NOT EXISTS platform_events_day ON platform_events(day);
CREATE TABLE IF NOT EXISTS platform_contacts (
 tenant uuid NOT NULL, mailbox uuid NOT NULL,
 address text NOT NULL, payload text NOT NULL, verified boolean NOT NULL,
 challenge text UNIQUE, valid_until timestamptz,
 connected_on date NOT NULL, last_report date,
 PRIMARY KEY (tenant,mailbox)
);
CREATE TABLE IF NOT EXISTS platform_settings (
 id text PRIMARY KEY, payload text NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_queue (
 id uuid PRIMARY KEY, dedup text NOT NULL UNIQUE,
 kind text NOT NULL, address text NOT NULL, payload text,
 state text NOT NULL DEFAULT 'waiting' CHECK(state in ('waiting','sending','sent','failed')),
 tries integer NOT NULL DEFAULT 0,
 queued_at timestamptz NOT NULL DEFAULT now(),
 run_at timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL
);
ALTER TABLE platform_queue ADD COLUMN IF NOT EXISTS mailbox uuid;
CREATE INDEX IF NOT EXISTS platform_queue_ready ON platform_queue(state,run_at);
CREATE INDEX IF NOT EXISTS platform_queue_safety ON platform_queue(address,kind,queued_at);
