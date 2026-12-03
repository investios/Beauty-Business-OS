-- R0-26: индивидуальный срок повторного визита клиента (перекрывает срок по услуге и общий срок).
CREATE TABLE IF NOT EXISTS client_rebook (
  client_id TEXT PRIMARY KEY REFERENCES clients(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  days INTEGER NOT NULL CHECK (days BETWEEN 7 AND 365),
  updated_at TEXT NOT NULL
);
