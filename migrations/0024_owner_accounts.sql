-- R0-03: учётная запись владельца салона. Только добавляет таблицу; безопасно запускать повторно.
-- session_epoch: «выйти со всех устройств» увеличивает число, и старые сессии перестают работать.
-- password_hash: личный пароль салона (PBKDF2). Пока он не задан, действует общий пароль из секрета.
-- totp_*: второй шаг входа кодом из приложения (Google Authenticator и подобные).
CREATE TABLE IF NOT EXISTS owner_accounts (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  session_epoch INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT,
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
