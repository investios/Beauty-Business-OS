-- R0-14: импорт клиентов из CSV. Сначала предпросмотр (ничего не создаётся), потом применение; каждый пакет можно отменить целиком.
CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  filename TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','applied','undone')),
  total INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  dup_count INTEGER NOT NULL DEFAULT 0,
  invalid_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  applied_at TEXT,
  undone_at TEXT
);
CREATE TABLE IF NOT EXISTS import_rows (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES import_batches(id),
  tenant_id TEXT NOT NULL,
  line INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new','duplicate','invalid','created','undone')),
  data TEXT NOT NULL,
  problem TEXT NOT NULL DEFAULT '',
  client_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_import_rows_batch ON import_rows(batch_id);
