-- R0-05: надёжная отправка. Перед отправкой письма запуск «занимает» задачу на короткое время (lease):
-- два параллельных запуска не отправят одно и то же дважды, а упавший запуск не оставляет задачу навсегда.
-- attempts считает попытки; после пяти временных сбоев подряд задача помечается failed (видна владельцу как сбой).
CREATE TABLE IF NOT EXISTS send_leases (
  notification_id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1
);
