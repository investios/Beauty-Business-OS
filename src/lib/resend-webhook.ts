import { nowIso, one, uuid, type Db } from "./db";
import { recordDelivery, type DeliveryState } from "./delivery";
import { suppress } from "./suppression";
import { captureReviewReply } from "./review-reply";

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Проверка подписи Svix/Resend: HMAC-SHA256 от «id.timestamp.тело», ключ = base64 после «whsec_». Окно по времени 5 минут. */
export async function verifySignature(secret: string, h: { id: string | null; ts: string | null; sig: string | null }, raw: string, nowMs = Date.now()): Promise<boolean> {
  if (!h.id || !h.ts || !h.sig || !secret.startsWith("whsec_")) return false;
  if (Math.abs(nowMs / 1000 - Number(h.ts)) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", unb64(secret.slice(6)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h.id}.${h.ts}.${raw}`))));
    return h.sig.split(" ").some((p) => { const v = p.split(",")[1] ?? ""; return v.length === mac.length && v.split("").reduce((a, c, i) => a | (c.charCodeAt(0) ^ mac.charCodeAt(i)), 0) === 0; });
  } catch { return false; }
}

const MAP: Record<string, DeliveryState> = { "email.sent": "sent", "email.delivered": "delivered", "email.bounced": "failed", "email.failed": "failed", "email.complained": "failed" };

type Evt = { type: string; data?: { email_id?: string; from?: string; to?: string[] | string; subject?: string; tags?: unknown; bounce?: unknown } };
const tagOf = (tags: unknown, name: string): string | null => {
  if (Array.isArray(tags)) return (tags.find((t) => t && (t as { name?: string }).name === name) as { value?: string } | undefined)?.value ?? null;
  if (tags && typeof tags === "object") return ((tags as Record<string, string>)[name]) ?? null;
  return null;
};

/** Обработка события. Возвращает коротко, что сделано. Повтор того же svix-id игнорируется. */
export async function handleEvent(db: Db, eventId: string, evt: Evt, fetchBody?: (emailId: string) => Promise<string | null>): Promise<string> {
  const first = await db.run("INSERT OR IGNORE INTO webhook_events(id,provider,type,received_at) VALUES (?1,'resend',?2,?3)", [eventId, evt.type, nowIso()]);
  if (first.changes !== 1) return "duplicate";
  const d = evt.data ?? {};
  if (evt.type === "email.received") {
    const to = (Array.isArray(d.to) ? d.to[0] : d.to ?? "").toLowerCase();
    const t = await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM tenant_outbound WHERE lower(inbound_address)=?1", [to]);
    if (!t || !d.email_id) return "no_tenant";
    const body = fetchBody ? await fetchBody(d.email_id).catch(() => null) : null;
    await db.run("INSERT OR IGNORE INTO inbound_emails(id,tenant_id,provider_email_id,from_addr,to_addr,subject,body_text,received_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
      [uuid(), t.tenant_id, d.email_id, String(d.from ?? "").slice(0, 200), to.slice(0, 200), String(d.subject ?? "").slice(0, 300), body ? body.slice(0, 8000) : null, nowIso()]);
    await captureReviewReply(db, t.tenant_id, String(d.from ?? ""), body).catch(() => null);
    return "inbound_saved";
  }
  const st = MAP[evt.type]; const nid = tagOf(d.tags, "notification_id");
  if (!st || !nid) return "ignored";
  const n = await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM notifications WHERE id=?1", [nid]);
  if (!n) return "no_notification";
  await recordDelivery(db, n.tenant_id, nid, st, `${evt.type}`);
  if (evt.type === "email.bounced" || evt.type === "email.complained") {
    const to = String(Array.isArray(d.to) ? d.to[0] : d.to ?? "");
    if (to) await suppress(db, n.tenant_id, to, evt.type === "email.bounced" ? "bounce" : "complaint", "all");
  }
  return st;
}

/** Тело входящего письма: запрос к Resend. При любой ошибке возвращает null (письмо сохранится без текста). */
export async function fetchReceivedBody(emailId: string): Promise<string | null> {
  const key = process.env.RESEND_API_KEY; if (!key) return null;
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) return null;
  const j = (await r.json()) as { text?: string; html?: string };
  return j.text ?? (j.html ? j.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : null);
}
