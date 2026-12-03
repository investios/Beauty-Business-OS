import { nowIso, one, rows, type Db } from "./db";
import { getAvailability } from "./booking";
import { getOwnerChannels, telegramTransportFor } from "./telegram";
import { getOwnerEmail } from "./owner-alerts";
import { getTransportFor } from "./transport";
import { gateTransport } from "./outbound-gate";
import { getMasterState } from "./master-state";
import { SITE_URL } from "./seo";
import { addLocalDays, formatLocal, localParts, zonedToUtc } from "./tz";

export type Brief = {
  day: string; label: string;
  visits: { time: string; name: string; service: string; durationMin: number; first: boolean; notes: string[] }[];
  free: string[];
  open: { questions: number; complaints: number; waitlist: number; requested: number; atRisk: number };
};
const z2 = (n: number) => String(n).padStart(2, "0");
const safe = async <T,>(f: () => Promise<T>, d: T) => { try { return await f(); } catch { return d; } };

/** Сводка на завтра: кто придёт, первый ли визит, что важно знать (заметки «пожелания», «технические», «здоровье»), и что ждёт решения мастера. */
export async function buildBrief(db: Db, tenantId: string, nowMs: number): Promise<Brief> {
  const p = localParts(nowMs), t = addLocalDays(p.y, p.mo, p.d, 1);
  const a = zonedToUtc(t.y, t.mo, t.d, 0, 0), b = zonedToUtc(t.y, t.mo, t.d + 1, 0, 0);
  const from = a.status === "ok" ? a.utcMs : nowMs, to = b.status === "ok" ? b.utcMs : from + 86400000;
  const appts = await rows<{ id: string; start_at: string; name: string; client_id: string; title_i18n: Record<string, string>; duration_min: number }>(db,
    "SELECT a.id,a.start_at,c.name,c.id client_id,s.title_i18n,s.duration_min FROM appointments a JOIN clients c ON c.id=a.client_id JOIN services s ON s.id=a.service_id WHERE a.tenant_id=?1 AND a.status='confirmed' AND a.start_at>=?2 AND a.start_at<?3 ORDER BY a.start_at",
    [tenantId, new Date(from).toISOString(), new Date(to).toISOString()]);
  const visits: Brief["visits"] = [];
  for (const x of appts) {
    const before = await rows<{ n: number }>(db, "SELECT count(*) n FROM appointments WHERE client_id=?1 AND tenant_id=?2 AND status='completed' AND start_at<?3", [x.client_id, tenantId, x.start_at]);
    const notes = await safe(() => rows<{ category: string; body: string }>(db, "SELECT category,body FROM client_notes WHERE client_id=?1 AND tenant_id=?2 AND category IN ('preference','technical','health') ORDER BY created_at DESC LIMIT 3", [x.client_id, tenantId]), []);
    visits.push({ time: formatLocal(new Date(x.start_at).getTime(), "ru").split(",").pop()!.trim(), name: x.name, service: x.title_i18n.ru, durationMin: x.duration_min, first: before[0].n === 0, notes: notes.map((n) => n.body.slice(0, 160)) });
  }
  const n = async (sql: string) => safe(async () => (await rows<{ n: number }>(db, sql, [tenantId]))[0].n, 0);
  const short = await one<{ id: string }>(db, "SELECT id FROM services WHERE tenant_id=?1 AND active=1 ORDER BY duration_min LIMIT 1", [tenantId]).catch(() => null);
  const free = short ? (await getAvailability(db, { tenantId, serviceId: short.id, from: new Date(from), days: 1, now: new Date(nowMs) }).catch(() => [])).filter((x) => x.startUtc >= new Date(from).toISOString() && x.startUtc < new Date(to).toISOString()).slice(0, 8).map((x) => formatLocal(new Date(x.startUtc).getTime(), "ru").split(",").pop()!.trim()) : [];
  return {
    day: `${t.y}-${z2(t.mo)}-${z2(t.d)}`,
    label: new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Dublin", weekday: "long", day: "numeric", month: "long" }).format(new Date(from + 12 * 3600000)),
    visits, free,
    open: {
      questions: await n("SELECT count(*) n FROM handoffs WHERE tenant_id=?1 AND status='open'"),
      complaints: await n("SELECT count(*) n FROM complaints WHERE tenant_id=?1 AND status='open'"),
      waitlist: await n("SELECT count(*) n FROM waitlist WHERE tenant_id=?1 AND status IN ('waiting','offered')"),
      requested: await n("SELECT count(*) n FROM appointments WHERE tenant_id=?1 AND status='requested'"),
      atRisk: await n("SELECT count(*) n FROM client_state WHERE tenant_id=?1 AND status IN ('at_risk','overdue')"),
    },
  };
}
export async function saveBrief(db: Db, tenantId: string, b: Brief) {
  await db.run("INSERT INTO daily_briefs(tenant_id,day,body,created_at) VALUES (?1,?2,?3,?4) ON CONFLICT(tenant_id,day) DO UPDATE SET body=?3, created_at=?4", [tenantId, b.day, JSON.stringify(b), nowIso()]);
}

/** R0-30: вечерняя сводка уходит мастеру наружу с минимумом персональных данных: только имена без фамилий, время, длительность, число вопросов и ссылка в кабинет.
 *  Заметки о здоровье и контакты не отправляются. Один раз в день; в режиме «не беспокоить» откладывается. */
export function briefText(b: Brief): { subject: string; body: string } {
  const first = (n: string) => n.trim().split(/\s+/)[0];
  const lines = b.visits.length ? b.visits.map((v) => `${v.time}, ${first(v.name)}${v.first ? " (первый визит)" : ""}: ${v.service}, ${v.durationMin} мин`) : ["Визитов нет"];
  const o = b.open;
  return { subject: `Завтра, ${b.label}: визитов ${b.visits.length}`, body: [`Завтра, ${b.label}`, "", ...lines, "", b.free.length ? `Свободно: ${b.free.join(", ")}` : "Свободных окон нет", "", `Ждут решения: вопросов ${o.questions}, жалоб ${o.complaints}, заявок ${o.requested}, лист ожидания ${o.waitlist}.`, "", `Подробности в кабинете: ${SITE_URL}/owner/today`].join("\n") };
}
export async function deliverBrief(db: Db, tenantId: string, b: Brief, nowMs = Date.now()): Promise<{ sent: number; simulated: number; skipped: string | null }> {
  const res = { sent: 0, simulated: 0, skipped: null as string | null };
  const key = `brief:${b.day}`;
  if (await one(db, "SELECT 1 x FROM owner_alert_log WHERE tenant_id=?1 AND alert_key=?2", [tenantId, key]).catch(() => null)) return { ...res, skipped: "already_sent" };
  if ((await getMasterState(db, tenantId, nowMs)).state === "dnd") return { ...res, skipped: "dnd" };
  const to = await getOwnerEmail(db, tenantId), ch = await getOwnerChannels(db, tenantId);
  const useEmail = !!to && ch.email === 1, useTg = ch.telegram === 1 && !!ch.telegram_chat_id;
  if (!useEmail && !useTg) return { ...res, skipped: "no_channel" };
  const m = briefText(b); const rs = [];
  if (useEmail) { const em = await getTransportFor(db, tenantId, to!); const g = await gateTransport(db, tenantId, "email", to!, em); rs.push(await g.transport.send({ tenantId, to: to!, subject: m.subject, body: m.body, kind: "owner_alert", idempotencyKey: `owner:${key}`, from: g.from, replyTo: g.replyTo })); }
  if (useTg) { const g = await gateTransport(db, tenantId, "telegram", ch.telegram_chat_id!, { transport: await telegramTransportFor(db, tenantId) }); rs.push(await g.transport.send({ tenantId, to: ch.telegram_chat_id!, subject: m.subject, body: m.body, kind: "owner_alert", idempotencyKey: `owner:tg:${key}` })); }
  if (rs.every((r) => r.status === "failed")) return { ...res, skipped: "failed" };
  const best = rs.some((r) => r.status === "sent") ? "sent" : "simulated";
  await db.run("INSERT OR IGNORE INTO owner_alert_log(alert_key,tenant_id,kind,status,created_at) VALUES (?1,?2,'brief',?3,?4)", [key, tenantId, best, nowIso()]);
  if (best === "sent") res.sent++; else res.simulated++;
  return res;
}
