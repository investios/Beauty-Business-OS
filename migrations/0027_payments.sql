-- R0-12: оплата и возврат записываются отдельно от записи на визит (запись может быть состоявшейся, но не оплаченной, и наоборот).
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  appointment_id TEXT NOT NULL REFERENCES appointments(id),
  kind TEXT NOT NULL CHECK (kind IN ('paid','refund')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'EUR',
  method TEXT NOT NULL DEFAULT 'other' CHECK (method IN ('cash','card','transfer','other')),
  note TEXT NOT NULL DEFAULT '',
  idem_key TEXT,
  recorded_by TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, idem_key)
);
CREATE INDEX IF NOT EXISTS idx_payments_appt ON payments(tenant_id, appointment_id);
