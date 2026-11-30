import { auditStmt, nowIso, one, uuid, type Db } from "./db";

/** Цитата из предыдущего письма и подпись не должны попадать в отзыв */
function cleanReply(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const l of lines) {
    if (/^>/.test(l.trim()) || /^(On .+ wrote:|.*(написал|написала|пише)\(?а?\)?:\s*)$/i.test(l.trim()) || /^-{2,}\s*(Original|Исходное)/i.test(l.trim()) || /^_{5,}/.test(l.trim())) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

/** Оценка 1–5 в начале ответа: «5», «4 — всё хорошо», «Оценка: 5», «5/5», «пять» не разбираем (честно не угадываем) */
export function parseRating(text: string): { rating: number; body: string } | null {
  const t = cleanReply(text);
  const m = t.match(/^\s*(?:оценка|rating|score|ocenka)?\s*[:\-–—]?\s*([1-5])(?:\s*(?:\/|из|of)\s*5)?(?![\d])/i);
  if (!m) return null;
  const body = t.slice(m[0].length).replace(/^[\s.,:;!\-–—)]+/, "").trim();
  return { rating: Number(m[1]), body };
}

/** Ответ клиента на просьбу об отзыве становится отзывом на карточке (источник «email»), мастер видит и может скрыть.
 *  Работает, только если клиент найден по адресу отправителя, ему уходила просьба в последние 21 день и по этой записи отзыва ещё нет. */
export async function captureReviewReply(db: Db, tenantId: string, fromAddr: string, bodyText: string | null): Promise<"review_saved" | "no_match"> {
  if (!bodyText) return "no_match";
  const addr = (fromAddr.match(/<([^>]+)>/)?.[1] ?? fromAddr).trim().toLowerCase();
  const parsed = parseRating(bodyText);
  if (!parsed) return "no_match";
  return saveReview(db, tenantId, "c.contact_norm=?2", addr, parsed, "email");
}

/** То же, но клиент известен по чату (Telegram): ищем просьбу об отзыве по id клиента */
export async function captureReviewByClient(db: Db, tenantId: string, clientId: string, bodyText: string): Promise<"review_saved" | "no_match"> {
  const parsed = parseRating(bodyText);
  return parsed ? saveReview(db, tenantId, "c.id=?2", clientId, parsed, "telegram") : "no_match";
}

async function saveReview(db: Db, tenantId: string, who: string, whoVal: string, parsed: { rating: number; body: string }, via: string): Promise<"review_saved" | "no_match"> {
  const since = new Date(Date.now() - 21 * 86400000).toISOString();
  const req = await one<{ appt: string; client_id: string }>(db,
    `SELECT n.appointment_id appt, c.id client_id FROM notifications n JOIN appointments a ON a.id=n.appointment_id JOIN clients c ON c.id=a.client_id
     WHERE n.tenant_id=?1 AND n.kind='review_request' AND n.status='sent' AND n.created_at>?3 AND ${who}
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.appointment_id=n.appointment_id)
     ORDER BY n.created_at DESC LIMIT 1`, [tenantId, whoVal, since]).catch(() => null);
  if (!req) return "no_match";
  const id = uuid();
  await db.batch([
    { sql: "INSERT INTO reviews(id,tenant_id,client_id,appointment_id,rating,body,source,created_at) VALUES (?1,?2,?3,?4,?5,?6,?8,?7)", params: [id, tenantId, req.client_id, req.appt, parsed.rating, parsed.body.slice(0, 1500), nowIso(), via] },
    auditStmt(tenantId, "client", "review.add", id, { rating: parsed.rating, via }),
  ]);
  return "review_saved";
}
