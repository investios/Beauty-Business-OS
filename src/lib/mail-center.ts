import { currentDelivery, type DeliveryState } from "./delivery";
import { rows, one, audit, type Db } from "./db";

export type InboxRow = { id: string; from_addr: string; subject: string | null; body_text: string | null; status: "new" | "read" | "handled"; received_at: string; client_id: string | null; client_name: string | null };
export type OutRow = { id: string; kind: string; subject: string | null; body: string | null; mode: string; processed_at: string; client_name: string; contact: string; delivery: DeliveryState | null };

const addrOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

/** Входящие письма салона. Если отправитель уже клиент, показываем его карточку. */
export async function listInbox(db: Db, tenantId: string, limit = 50): Promise<InboxRow[]> {
  const r = await rows<Omit<InboxRow, "client_id" | "client_name">>(db,
    "SELECT id,from_addr,subject,body_text,status,received_at FROM inbound_emails WHERE tenant_id=?1 ORDER BY received_at DESC LIMIT ?2", [tenantId, limit]).catch(() => []);
  const out: InboxRow[] = [];
  for (const m of r) {
    const c = await one<{ id: string; name: string }>(db, "SELECT id,name FROM clients WHERE tenant_id=?1 AND contact_norm=?2", [tenantId, addrOf(m.from_addr)]).catch(() => null);
    out.push({ ...m, client_id: c?.id ?? null, client_name: c?.name ?? null });
  }
  return out;
}
export const unreadCount = async (db: Db, tenantId: string) =>
  (await one<{ n: number }>(db, "SELECT count(*) AS n FROM inbound_emails WHERE tenant_id=?1 AND status='new'", [tenantId]).catch(() => null))?.n ?? 0;

export async function markInbox(db: Db, tenantId: string, id: string, status: "new" | "read" | "handled") {
  const r = await db.run("UPDATE inbound_emails SET status=?3 WHERE tenant_id=?1 AND id=?2", [tenantId, id, status]);
  if (r.changes) await audit(db, tenantId, "owner", "mail.inbox." + status, id);
}

/** Письма, которые система сформировала или отправила клиентам, со статусом доставки. */
export async function listOutbox(db: Db, tenantId: string, limit = 50): Promise<OutRow[]> {
  const r = await rows<Omit<OutRow, "delivery">>(db,
    `SELECT n.id,n.kind,m.subject,m.body,m.mode,m.processed_at,c.name AS client_name,c.contact
     FROM lifecycle_messages m JOIN notifications n ON n.id=m.notification_id JOIN appointments a ON a.id=n.appointment_id JOIN clients c ON c.id=a.client_id
     WHERE m.tenant_id=?1 ORDER BY m.processed_at DESC LIMIT ?2`, [tenantId, limit]).catch(() => []);
  return Promise.all(r.map(async (x) => ({ ...x, delivery: await currentDelivery(db, tenantId, x.id) })));
}
