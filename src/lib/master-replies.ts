import { auditStmt, js, nowIso, one, rows, uuid, type Db } from "./db";
import { telegramTransportFor } from "./telegram";
import type { MessageTransport } from "./transport";
import { gateTransport } from "./outbound-gate";
import { isTransientError } from "./send-lease";

/** Очередь вопросов мастеру: ответ мастера из кабинета попадает в тот же диалог и возвращается клиенту. */
export async function replyToHandoff(db: Db, tenantId: string, handoffId: string, text: string, by = "owner"): Promise<boolean> {
  const body = text.trim().slice(0, 1500);
  if (!body) return false;
  const h = await one<{ id: string; conversation_id: string; status: string }>(db, "SELECT id,conversation_id,status FROM handoffs WHERE id=?1 AND tenant_id=?2", [handoffId, tenantId]);
  if (!h) return false;
  const at = nowIso(), msgId = uuid();
  await db.batch([
    { sql: "INSERT INTO messages(id,conversation_id,role,content,meta,created_at) VALUES (?1,?2,'assistant',?3,?4,?5)", params: [msgId, h.conversation_id, body, js({ kind: "master_reply", handoffId, delivery: { status: "pending" } }), at] },
    { sql: "UPDATE handoffs SET status='resolved' WHERE id=?1 AND tenant_id=?2", params: [handoffId, tenantId] },
    auditStmt(tenantId, by, "handoff.reply", handoffId),
  ]);
  await deliverMasterReply(db, tenantId, msgId);
  return true;
}

/** Только ответы мастера (а не весь диалог) и только по идентификатору диалога, известному клиенту. */
export async function masterRepliesSince(db: Db, tenantId: string, conversationId: string, afterIso: string) {
  const after = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(afterIso) ? afterIso : "1970-01-01T00:00:00.000Z";
  return rows<{ id: string; content: string; created_at: string }>(db,
    `SELECT m.id,m.content,m.created_at FROM messages m JOIN conversations c ON c.id=m.conversation_id
     WHERE c.id=?1 AND c.tenant_id=?2 AND m.role='assistant' AND json_extract(m.meta,'$.kind')='master_reply' AND m.created_at>?3 ORDER BY m.created_at, m.rowid LIMIT 20`, [conversationId, tenantId, after]);
}

/** R0-17: ответ мастера уходит клиенту в тот канал, откуда он пишет. Статус честный: pending (ждёт повтора), sent (принял Telegram),
 *  blocked (замок/клиент заблокировал бота), failed (ошибка), in_dialog (клиент увидит ответ в чате на сайте). «Отправлено» без подтверждения провайдера не пишем. */
export type ReplyDelivery = { status: "pending" | "sent" | "blocked" | "failed" | "in_dialog"; channel?: string; error?: string; at?: string };
export async function deliverMasterReply(db: Db, tenantId: string, messageId: string, transport?: MessageTransport): Promise<ReplyDelivery> {
  const m = await one<{ id: string; content: string; conversation_id: string; meta: Record<string, unknown> | string }>(db, "SELECT m.id,m.content,m.conversation_id,m.meta FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?1 AND c.tenant_id=?2", [messageId, tenantId]);
  if (!m) return { status: "failed", error: "not_found" };
  const meta = (typeof m.meta === "string" ? JSON.parse(m.meta) : m.meta) as Record<string, unknown>;
  const prev = meta.delivery as ReplyDelivery | undefined;
  if (prev && (prev.status === "sent" || prev.status === "in_dialog")) return prev;
  const save = async (d: ReplyDelivery) => { d.at = nowIso(); await db.run("UPDATE messages SET meta=?2 WHERE id=?1", [messageId, js({ ...meta, delivery: d })]); return d; };
  const idn = await one<{ external_id: string; blocked: number }>(db, "SELECT external_id,blocked FROM channel_identities WHERE tenant_id=?1 AND channel='telegram' AND conversation_id=?2 LIMIT 1", [tenantId, m.conversation_id]);
  if (!idn) return save({ status: "in_dialog", channel: "web" });
  if (idn.blocked) return save({ status: "blocked", channel: "telegram", error: "blocked_by_user" });
  const tf = await gateTransport(db, tenantId, "telegram", idn.external_id, { transport: transport ?? await telegramTransportFor(db, tenantId) });
  const out = await tf.transport.send({ tenantId, to: idn.external_id, subject: "", body: m.content, kind: "master_reply", idempotencyKey: `reply:${messageId}` });
  if (out.status === "sent") return save({ status: "sent", channel: "telegram" });
  if (out.status === "simulated") return save({ status: "blocked", channel: "telegram", error: out.blockedBy ?? "not_live" });
  return save({ status: isTransientError(out.error) ? "pending" : "failed", channel: "telegram", error: out.error });
}
export const REPLY_STATUS_LABEL: Record<ReplyDelivery["status"], string> = { pending: "ждёт повторной отправки", sent: "доставлено в Telegram", blocked: "не отправлено (замок или клиент заблокировал бота)", failed: "не отправлено: ошибка", in_dialog: "клиент увидит в чате на сайте" };
