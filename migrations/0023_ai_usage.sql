-- Учёт расходов на платную модель ИИ: одна строка на каждый вызов. Только добавляет таблицу.
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  conversation_id TEXT,
  at TEXT NOT NULL,
  source TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  tokens_in INTEGER NOT NULL,
  tokens_out INTEGER NOT NULL,
  cost_usd_micro INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_usage_tenant_at ON ai_usage(tenant_id, at);
