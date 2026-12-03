import { nowIso, one, rows, type Db } from "./db";
import { getTransportFor } from "./transport";
import { getOwnerChannels, telegramTransportFor } from "./telegram";
import { SITE_URL } from "./seo";
import { formatLocal } from "./tz";
import { getMasterState, isBusyState } from "./master-state";

/** Письма мастеру на личную почту: новая запись, визит закончился (пора отметить), ответ клиента, новый отзыв.
 *  Каждое событие уходит один раз (журнал owner_alert_log). Ничего не отправляется, пока адрес не указан в «Настройках». */
export async function getOwnerEmail(db: Db, tenantId: string): Promise<string | null> {
  try { return (await one<{ email: string | null }>(db, "SELECT email FROM owner_notify WHERE tenant_id=?1", [tenantId]))?.email ?? null; } catch { return null; }
}
export async function setOwnerEmail(db: Db, tenantId: string, email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return false;
  await db.run("INSERT INTO owner_notify(tenant_id,email,updated_at) VALUES (?1,?2,?3) ON CONFLICT(tenant_id) DO UPDATE SET email=?2,updated_at=?3", [tenantId, e || null, nowIso()]);
  return true;
}

type Alert = { key: string; kind: string; subject: string; body: string; covers?: string[] };
const clip = (s: string | null, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export async function collectAlerts(db: Db, tenantId: string, nowMs: number): Promise<Alert[]> {
  const out: Alert[] = [];
  const since = new Date(nowMs - 3 * 86400000).toISOString(), now = new Date(nowMs).toISOString();
  const seen = async (key: string) => !!(await one(db, "SELECT 1 x FROM owner_alert_log WHERE tenant_id=?1 AND alert_key=?2", [tenantId, key]));
  const link = (p: string) => `${SITE_URL}${p}`;
  const appts = await rows<{ id: string; status: string; start_at: string; end_at: string; created_at: string; name: string; contact: string; title: string | Record<string, string> }>(db,
    `SELECT a.id,a.status,a.start_at,a.end_at,a.created_at,c.name,c.contact,s.title_i18n title FROM appointments a JOIN clients c ON c.id=a.client_id JOIN services s ON s.id=a.service_id
     WHERE a.tenant_id=?1 AND a.created_at>?2 ORDER BY a.created_at LIMIT 100`, [tenantId, since]);
  const svc = (t: string | Record<string, string>) => { try { const o = typeof t === "string" ? JSON.parse(t) : t; return o.ru ?? o.en ?? ""; } catch { return ""; } };
  for (const a of appts) {
    if (a.status === "held") continue;
    const k = `appt_new:${a.id}`;
    if (!(await seen(k))) out.push({ key: k, kind: "appt_new", subject: `Новая запись: ${a.name}, ${formatLocal(new Date(a.start_at).getTime(), "ru")}`,
      body: `Клиент записался.\n\nКлиент: ${a.name} (${a.contact})\nУслуга: ${svc(a.title)}\nКогда: ${formatLocal(new Date(a.start_at).getTime(), "ru")}\n\nОткрыть запись: ${link(`/owner/appointments/${a.id}`)}` });
  }
  const ended = await rows<{ id: string; start_at: string; name: string; title: string | Record<string, string> }>(db,
    `SELECT a.id,a.start_at,c.name,s.title_i18n title FROM appointments a JOIN clients c ON c.id=a.client_id JOIN services s ON s.id=a.service_id
     WHERE a.tenant_id=?1 AND a.status='confirmed' AND a.end_at<=?2 AND a.end_at>?3 ORDER BY a.end_at LIMIT 100`, [tenantId, now, since]);
  for (const a of ended) {
    const k = `appt_done:${a.id}`;
    if (!(await seen(k))) out.push({ key: k, kind: "appt_done", subject: `Визит закончился: отметьте, как прошёл (${a.name})`,
      body: `Время визита прошло. Отметьте его состоявшимся, и клиенту пойдёт цепочка писем (как ощущения, отзыв, повторная запись, ссылка для друзей).\n\nКлиент: ${a.name}\nУслуга: ${svc(a.title)}\nБыла запись: ${formatLocal(new Date(a.start_at).getTime(), "ru")}\n\nОтметить визит: ${link(`/owner/appointments/${a.id}`)}` });
  }
  const inb = await rows<{ id: string; from_addr: string; subject: string | null; body_text: string | null }>(db,
    "SELECT id,from_addr,subject,body_text FROM inbound_emails WHERE tenant_id=?1 AND received_at>?2 ORDER BY received_at LIMIT 50", [tenantId, since]).catch(() => []);
  for (const m of inb) {
    const k = `inbound:${m.id}`;
    if (!(await seen(k))) out.push({ key: k, kind: "inbound", subject: `Ответ клиента: ${clip(m.subject, 80) || "(без темы)"}`,
      body: `Пришло письмо.\n\nОт: ${m.from_addr}\nТема: ${clip(m.subject, 120)}\n\n${clip(m.body_text, 600) || "(текст письма недоступен, откройте в CRM)"}\n\nОткрыть почту: ${link("/owner/mail")}` });
  }
  const rev = await rows<{ id: string; rating: number; body: string; name: string }>(db,
    "SELECT r.id,r.rating,r.body,c.name FROM reviews r JOIN clients c ON c.id=r.client_id WHERE r.tenant_id=?1 AND r.source IN ('email','telegram') AND r.created_at>?2 ORDER BY r.created_at LIMIT 50", [tenantId, since]).catch(() => []);
  for (const r of rev) {
    const k = `review:${r.id}`;
    if (!(await seen(k))) out.push({ key: k, kind: "review", subject: `Новый отзыв: ${r.rating} из 5, ${r.name}`, body: `Клиент оставил отзыв в ответ на просьбу.\n\nКлиент: ${r.name}\nОценка: ${r.rating} из 5\n${r.body ? `Текст: ${clip(r.body, 600)}\n` : ""}\nОткрыть клиентов: ${link("/owner/clients")}` });
  }
  // R0-08: письма, которые не удалось доставить (постоянная ошибка или исчерпаны повторы): видно сразу, а не при разборе жалобы
  const bad = await rows<{ id: string; kind: string; error: string | null; scheduled_for: string }>(db,
    "SELECT id,kind,error,scheduled_for FROM notifications WHERE tenant_id=?1 AND status='failed' AND scheduled_for>?2 ORDER BY scheduled_for LIMIT 20", [tenantId, since]).catch(() => []);
  for (const f of bad) {
    const k = `delivery_failed:${f.id}`;
    if (!(await seen(k))) out.push({ key: k, kind: "delivery_failed", subject: `Сообщение клиенту не доставлено (${f.kind})`,
      body: `Не удалось отправить сообщение клиенту.\n\nТип: ${f.kind}\nПричина: ${clip(f.error, 200) || "неизвестна"}\nЗапланировано на: ${formatLocal(new Date(f.scheduled_for).getTime(), "ru")}\n\nОткройте раздел сообщений в CRM и свяжитесь с клиентом сами: ${link("/owner/mail")}` });
  }
  return out;
}

/** Отправляет накопившиеся уведомления (не больше 20 за запуск). Отмеченное в журнале повторно не уходит. */
export async function runOwnerAlerts(db: Db, tenantId: string, nowMs = Date.now()): Promise<{ sent: number; simulated: number; failed: number; skipped: boolean }> {
  const res = { sent: 0, simulated: 0, failed: 0, skipped: false };
  const to = await getOwnerEmail(db, tenantId), ch = await getOwnerChannels(db, tenantId);
  const useEmail = !!to && ch.email === 1, useTg = ch.telegram === 1 && !!ch.telegram_chat_id;
  if (!useEmail && !useTg) return { ...res, skipped: true };
  let alerts: Alert[];
  try { alerts = await collectAlerts(db, tenantId, nowMs); } catch { return { ...res, skipped: true }; }
  // R0-29: на процедуре, «не работаю» и «не беспокоить» обычные уведомления копятся и не прерывают (даже о VIP). Не отправленное не попадает в журнал, значит уйдёт позже.
  // Исключение только для срочных рисков (kind «urgent»), их подтверждает система, а не клиент.
  const st = await getMasterState(db, tenantId, nowMs);
  if (isBusyState(st.state)) alerts = alerts.filter((a) => a.kind === "urgent");
  if (!alerts.length) return { ...res, skipped: false };
  // При большой очереди (например, после процедуры или перерыва) одним пакетом, а не россыпью сообщений
  if (alerts.length > 3) alerts = [{ key: `digest:${alerts[0].key}`, kind: "digest", subject: `Накопилось: ${alerts.length} уведомлений`, body: alerts.map((a, i) => `${i + 1}. ${a.subject}`).join("\n") + `\n\nПодробности: ${SITE_URL}/owner`, covers: alerts.map((a) => a.key) }];
  const em = useEmail ? await getTransportFor(db, tenantId, to!) : null, tg = useTg ? await telegramTransportFor(db, tenantId) : null;
  for (const a of alerts.slice(0, 20)) {
    const results = [
      em ? await em.transport.send({ tenantId, to: to!, subject: a.subject, body: a.body, kind: "owner_alert", idempotencyKey: `owner:${a.key}`, from: em.from, replyTo: em.replyTo }) : null,
      tg ? await tg.send({ tenantId, to: ch.telegram_chat_id!, subject: a.subject, body: a.body, kind: "owner_alert", idempotencyKey: `owner:tg:${a.key}` }) : null,
    ].filter((r) => !!r);
    if (results.every((r) => r!.status === "failed")) { res.failed++; continue; } // не записываем в журнал: повторим на следующем запуске
    const best = results.find((r) => r!.status === "sent") ? "sent" : "simulated";
    if (best === "sent") res.sent++; else res.simulated++;
    for (const k of a.covers ?? [a.key]) await db.run("INSERT OR IGNORE INTO owner_alert_log(alert_key,tenant_id,kind,status,created_at) VALUES (?1,?2,?3,?4,?5)", [k, tenantId, a.covers ? "digest" : a.kind, best, nowIso()]);
  }
  return res;
}
