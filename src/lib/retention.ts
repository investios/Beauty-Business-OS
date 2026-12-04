import { rows, type Db } from "./db";
import { eraseClient } from "./privacy";
import { RETENTION } from "./privacy-policy";

/** Сроки хранения из политики конфиденциальности (RETENTION). Диалоги с ассистентом удаляются через 12 месяцев; карточки клиентов без визитов и обращений 3 года обезличиваются. Будущие записи защищают клиента от удаления. */
const monthsAgo = (now: number, m: number) => { const d = new Date(now); d.setUTCMonth(d.getUTCMonth() - m); return d.toISOString(); };

export async function runRetention(db: Db, tenantId: string, nowMs: number): Promise<{ conversations: number; clients: number }> {
  const chatCut = monthsAgo(nowMs, RETENTION.chatMonths);
  const old = await rows<{ id: string }>(db, "SELECT id FROM conversations WHERE tenant_id=?1 AND created_at<?2 LIMIT 200", [tenantId, chatCut]);
  if (old.length) {
    const ph = old.map((_, i) => `?${i + 1}`).join(","), ids = old.map((o) => o.id);
    await db.run(`DELETE FROM messages WHERE conversation_id IN (${ph})`, ids);
    await db.run(`DELETE FROM handoffs WHERE conversation_id IN (${ph})`, ids).catch(() => {});
    await db.run(`DELETE FROM conversations WHERE id IN (${ph})`, ids);
  }
  const clientCut = monthsAgo(nowMs, RETENTION.clientYearsAfterLastVisit * 12);
  const stale = await rows<{ id: string }>(db,
    `SELECT c.id FROM clients c WHERE c.tenant_id=?1 AND c.contact_norm NOT LIKE 'erased:%' AND c.created_at<?2
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.client_id=c.id AND a.start_at>=?2)
       AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.client_id=c.id AND v.created_at>=?2) LIMIT 50`, [tenantId, clientCut]);
  for (const s of stale) await eraseClient(db, tenantId, s.id);
  return { conversations: old.length, clients: stale.length };
}
