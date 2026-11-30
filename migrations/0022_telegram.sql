-- Telegram: бот салона, привязка чатов клиентов и мастера. Только добавляет таблицы.
CREATE TABLE IF NOT EXISTS tenant_telegram (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  bot_username TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_identities (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  channel TEXT NOT NULL,
  external_id TEXT NOT NULL,
  client_id TEXT REFERENCES clients(id),
  conversation_id TEXT,
  locale TEXT NOT NULL DEFAULT 'ru',
  state TEXT NOT NULL DEFAULT '{}',
  blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, channel, external_id)
);
CREATE INDEX IF NOT EXISTS idx_channel_identities_client ON channel_identities(tenant_id, client_id);
CREATE TABLE IF NOT EXISTS owner_channels (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  email INTEGER NOT NULL DEFAULT 1 CHECK (email IN (0,1)),
  telegram INTEGER NOT NULL DEFAULT 0 CHECK (telegram IN (0,1)),
  telegram_chat_id TEXT,
  link_code TEXT,
  link_code_expires TEXT,
  updated_at TEXT NOT NULL
);
