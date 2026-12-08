-- Vitrina Atlas schema v1. Run once against the dedicated PostgreSQL database.
CREATE TABLE IF NOT EXISTS atlas_tenants (
  id text PRIMARY KEY,
  name text NOT NULL,
  plan text NOT NULL DEFAULT 'Inicial',
  suspended boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS atlas_users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  role text NOT NULL CHECK (role IN ('owner','operator')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS atlas_products (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  slug text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price integer NOT NULL CHECK (price >= 0),
  cost integer NOT NULL CHECK (cost >= 0),
  stock integer NOT NULL CHECK (stock >= 0),
  image_url text NOT NULL DEFAULT '',
  variants jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'active',
  source text NOT NULL DEFAULT 'Manual',
  demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);
CREATE TABLE IF NOT EXISTS atlas_orders (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  product_id text NOT NULL REFERENCES atlas_products(id),
  customer text NOT NULL,
  phone text NOT NULL,
  department text NOT NULL,
  municipality text NOT NULL,
  address text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  variant text NOT NULL DEFAULT '',
  payment_method text NOT NULL DEFAULT 'contraentrega',
  channel text NOT NULL DEFAULT 'Tienda',
  status text NOT NULL DEFAULT 'Pendiente de confirmación',
  total integer NOT NULL CHECK (total >= 0),
  demo boolean NOT NULL DEFAULT false,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
ALTER TABLE atlas_orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'contraentrega';
ALTER TABLE atlas_orders ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
ALTER TABLE atlas_products ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'Manual';
ALTER TABLE atlas_products ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS atlas_products_tenant_idx ON atlas_products(tenant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS atlas_products_slug_global_idx ON atlas_products(slug);
CREATE INDEX IF NOT EXISTS atlas_orders_tenant_idx ON atlas_orders(tenant_id, created_at DESC);
CREATE TABLE IF NOT EXISTS atlas_jobs (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES atlas_tenants(id), type text NOT NULL,
 payload jsonb NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'queued', message text,
 run_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS atlas_jobs_queue_idx ON atlas_jobs(status, run_at);
CREATE TABLE IF NOT EXISTS atlas_records (
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('store','post','task')),
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS atlas_whatsapp_messages (
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  wa_message_id text NOT NULL,
  jid text NOT NULL,
  contact_name text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('incoming','outgoing')),
  body text NOT NULL,
  sent_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, wa_message_id)
);
CREATE INDEX IF NOT EXISTS atlas_whatsapp_messages_conversation_idx
  ON atlas_whatsapp_messages(tenant_id, jid, sent_at);
CREATE TABLE IF NOT EXISTS atlas_audit (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES atlas_tenants(id), actor_id text,
 action text NOT NULL, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS atlas_sales_agent_settings (
  tenant_id text PRIMARY KEY REFERENCES atlas_tenants(id),
  enabled boolean NOT NULL DEFAULT false,
  operator_control boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS atlas_sales_agent_replies (
  tenant_id text NOT NULL REFERENCES atlas_tenants(id),
  inbound_message_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, inbound_message_id)
);
