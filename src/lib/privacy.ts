import { audit, nowIso, rows, one, type Db } from "./db";

/** R0-09: выдача и удаление данных одного клиента (право доступа и право на удаление). Только в пределах салона. */
async function conversationIds(db: Db, tenantId: string, clientId: string): Promise<string[]> {
  const a = await rows<{ id: string }>(db, "SELECT id FROM conversations WHERE tenant_id=?1 AND client_id=?2", [tenantId, clientId]);
  const b = await rows<{ conversation_id: string }>(db, "SELECT conversation_id FROM channel_identities WHERE tenant_id=?1 AND client_id=?2 AND conversation_id IS NOT NULL", [tenantId, clientId]);
  return [...new Set([...a.map((x) => x.id), ...b.map((x) => x.conversation_id)])];
}
const marks = (n: number) => Array.from({ length: n }, (_, i) => `?${i + 2}`).join(",");

export async function exportClientData(db: Db, tenantId: string, clientId: string) {
  const client = await one<Record<string, unknown>>(db, "SELECT * FROM clients WHERE tenant_id=?1 AND id=?2", [tenantId, clientId]);
  if (!client) return null;
  const by = (t: string, col = "client_id") => rows(db, `SELECT * FROM ${t} WHERE tenant_id=?1 AND ${col}=?2`, [tenantId, clientId]);
  const appts = await by("appointments"); const apptIds = (appts as { id: string }[]).map((a) => a.id);
  const convs = await conversationIds(db, tenantId, clientId);
  const inList = async (sql: string, ids: string[]) => (ids.length ? rows(db, sql.replace("{IN}", marks(ids.length)), [tenantId, ...ids]) : []);
  const data = {
    exportedAt: nowIso(), client,
    consents: await by("consents"), appointments: appts, notes: await by("client_notes"), complaints: await by("complaints"), reviews: await by("reviews"),
    loyalty: await by("loyalty_ledger"), statusHistory: await by("client_status_history"), identities: await by("channel_identities"),
    notifications: await inList("SELECT * FROM notifications WHERE tenant_id=?1 AND appointment_id IN ({IN})", apptIds),
    sentMessages: await inList("SELECT m.* FROM lifecycle_messages m JOIN notifications n ON n.id=m.notification_id WHERE m.tenant_id=?1 AND n.appointment_id IN ({IN})", apptIds),
    conversations: await inList("SELECT * FROM conversations WHERE tenant_id=?1 AND id IN ({IN})", convs),
    dialogMessages: convs.length ? await rows(db, `SELECT * FROM messages WHERE conversation_id IN (${convs.map((_, i) => `?${i + 1}`).join(",")})`, convs) : [],
  };
  await audit(db, tenantId, "owner", "privacy.export", clientId);
  return data;
}

/** Удаление: личные данные обезличиваются, тексты диалогов и писем стираются; записи о визитах остаются без имени (учёт), согласия сохраняют факт и дату. */
export async function eraseClient(db: Db, tenantId: string, clientId: string): Promise<{ ok: boolean }> {
  const client = await one<{ id: string; contact_norm: string }>(db, "SELECT id,contact_norm FROM clients WHERE tenant_id=?1 AND id=?2", [tenantId, clientId]);
  if (!client) return { ok: false };
  const convs = await conversationIds(db, tenantId, clientId);
  const appts = await rows<{ id: string }>(db, "SELECT id FROM appointments WHERE tenant_id=?1 AND client_id=?2", [tenantId, clientId]);
  const now = nowIso();
  if (convs.length) {
    const ph = convs.map((_, i) => `?${i + 1}`).join(",");
    await db.run(`DELETE FROM messages WHERE conversation_id IN (${ph})`, convs);
    await db.run(`DELETE FROM handoffs WHERE conversation_id IN (${ph})`, convs).catch(() => {});
    await db.run(`DELETE FROM conversations WHERE id IN (${ph})`, convs).catch(() => {});
  }
  for (const a of appts) {
    await db.run("UPDATE lifecycle_messages SET subject='', body='' WHERE notification_id IN (SELECT id FROM notifications WHERE appointment_id=?1)", [a.id]);
    await db.run("UPDATE notifications SET status='cancelled' WHERE appointment_id=?1 AND status='queued'", [a.id]);
    await db.run("UPDATE appointments SET manage_token='erased-' || id WHERE id=?1", [a.id]);
  }
  for (const t of ["client_notes", "complaints", "channel_identities", "referral_codes", "vip_requests"]) await db.run(`DELETE FROM ${t} WHERE tenant_id=?1 AND client_id=?2`, [tenantId, clientId]).catch(() => {});
  await db.run("DELETE FROM waitlist WHERE tenant_id=?1 AND contact=(SELECT contact FROM clients WHERE id=?2)", [tenantId, clientId]).catch(() => {});
  await db.run("UPDATE reviews SET body='' WHERE tenant_id=?1 AND client_id=?2", [tenantId, clientId]);
  // Стоп-лист хранит только адрес, по которому нельзя писать: чтобы удалённому клиенту не писали снова, адрес остаётся там без имени
  await db.run("INSERT INTO suppressions(id,tenant_id,contact_norm,scope,reason,created_at) VALUES (?1,?2,?3,'all','owner',?4)", [crypto.randomUUID(), tenantId, client.contact_norm, now]).catch(() => {});
  await db.run("UPDATE clients SET name='Удалённый клиент', contact='erased:' || id, contact_norm='erased:' || id, notes='', created_from='{}' WHERE id=?1 AND tenant_id=?2", [clientId, tenantId]);
  await audit(db, tenantId, "owner", "privacy.erase", clientId);
  return { ok: true };
}
