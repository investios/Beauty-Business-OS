-- Уведомления мастеру на личную почту: куда слать и журнал, чтобы одно событие не отправлялось дважды. Только добавляет таблицы.
CREATE TABLE IF NOT EXISTS owner_notify (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  email TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_alert_log (
  alert_key TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, alert_key)
);
