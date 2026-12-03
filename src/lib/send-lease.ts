import { one, uuid, type Db } from "./db";

export const MAX_ATTEMPTS = 5;
export const LEASE_MS = 2 * 60_000;
/** Занять задачу перед отправкой. Возвращает номер попытки или null, если задача занята другим запуском. Просроченную занятость можно перехватить. */
export async function claimSend(db: Db, notificationId: string, now: number): Promise<{ attempt: number; owner: string } | null> {
  const owner = uuid(), nowIso = new Date(now).toISOString(), exp = new Date(now + LEASE_MS).toISOString();
  const r = await db.run(`INSERT INTO send_leases(notification_id,owner,expires_at,attempts) VALUES (?1,?2,?3,1)
    ON CONFLICT(notification_id) DO UPDATE SET owner=?2, expires_at=?3, attempts=send_leases.attempts+1 WHERE send_leases.expires_at < ?4`, [notificationId, owner, exp, nowIso]);
  if (r.changes !== 1) return null;
  const row = await one<{ attempts: number; owner: string }>(db, "SELECT attempts,owner FROM send_leases WHERE notification_id=?1", [notificationId]);
  return row && row.owner === owner ? { attempt: row.attempts, owner } : null;
}
/** Временный сбой: подождать (1, 2, 4, 8 минут) и попробовать снова с тем же ключом идемпотентности. */
export const backoffMs = (attempt: number) => Math.min(30, 2 ** (attempt - 1)) * 60_000;
export async function deferSend(db: Db, notificationId: string, now: number, attempt: number) {
  await db.run("UPDATE send_leases SET expires_at=?2 WHERE notification_id=?1", [notificationId, new Date(now + backoffMs(attempt)).toISOString()]);
}
/** Ошибка считается временной, если повтор может помочь: сбой сети, 429, 5xx. */
export const isTransientError = (e?: string) => !!e && /^(resend|telegram)_(network|429|5\d\d)$/.test(e);
