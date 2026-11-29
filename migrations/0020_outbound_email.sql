-- Почта (Resend): настройки отправки салона, входящие письма, журнал событий провайдера. Только добавляет таблицы.
CREATE TABLE IF NOT EXISTS tenant_outbound (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  email_live INTEGER NOT NULL DEFAULT 0 CHECK (email_live IN (0,1)),
  from_address TEXT,
  reply_to TEXT,
  inbound_address TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inbound_emails (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  provider_email_id TEXT NOT NULL,
  from_addr TEXT NOT NULL,
  to_addr TEXT NOT NULL,
  subject TEXT,
  body_text TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','handled')),
  received_at TEXT NOT NULL,
  UNIQUE (tenant_id, provider_email_id)
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
