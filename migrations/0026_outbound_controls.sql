-- R0-04: аварийный выключатель исходящих сообщений для салона (дополняет глобальный флаг OUTBOUND_KILL_SWITCH).
CREATE TABLE IF NOT EXISTS outbound_controls (
  tenant_id TEXT PRIMARY KEY,
  paused INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  updated_at TEXT NOT NULL
);
