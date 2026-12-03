import { rows, one, type Db, type Param } from "./db";

/** Маркетинг и путь клиента для владельца платформы: воронка, хронология событий, отписки, полная выгрузка сырых данных. */
const safe = async <T,>(f: () => Promise<T>, d: T) => { try { return await f(); } catch { return d; } };
const sinceIso = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
const n = async (db: Db, sql: string, p: Param[]) => safe(async () => (await one<{ n: number }>(db, sql, p))?.n ?? 0, 0);

export type FunnelStep = { key: string; label: string; count: number; pctOfPrev: number | null };
export async function funnel(db: Db, t: string, days: number): Promise<FunnelStep[]> {
  const s = sinceIso(days);
  const sent = (kind: string) => n(db, "SELECT count(DISTINCT a.client_id) n FROM notifications nt JOIN appointments a ON a.id=nt.appointment_id WHERE nt.tenant_id=?1 AND nt.kind=?2 AND nt.status IN ('sent','delivered') AND nt.created_at>=?3", [t, kind, s]);
  const raw: [string, string, number][] = [
    ["conv", "Начали диалог", await n(db, "SELECT count(*) n FROM conversations WHERE tenant_id=?1 AND created_at>=?2", [t, s])],
    ["client", "Оставили контакт (стали клиентом)", await n(db, "SELECT count(*) n FROM clients WHERE tenant_id=?1 AND created_at>=?2", [t, s])],
    ["booked", "Записались", await n(db, "SELECT count(DISTINCT client_id) n FROM appointments WHERE tenant_id=?1 AND status<>'held' AND client_id IS NOT NULL AND created_at>=?2", [t, s])],
    ["completed", "Пришли на визит", await n(db, "SELECT count(DISTINCT client_id) n FROM appointments WHERE tenant_id=?1 AND status='completed' AND created_at>=?2", [t, s])],
    ["followup", "Получили вопрос «как ощущения»", await sent("followup")],
    ["review", "Получили просьбу об отзыве", await sent("review_request")],
    ["referral", "Получили приглашение для друзей", await sent("referral_invite")],
    ["rebook", "Получили напоминание о повторном визите", await sent("rebook")],
  ];
  return raw.map(([key, label, count], i) => ({ key, label, count, pctOfPrev: i === 0 || raw[i - 1][2] === 0 ? null : Math.round((count / raw[i - 1][2]) * 100) }));
}

export type JourneyEvent = { at: string; client: string; contact: string; event: string; detail: string };
/** Хронология: одна строка = одно событие в пути клиента, от первого контакта до отписки. */
export async function journey(db: Db, t: string, days: number, limit = 5000): Promise<JourneyEvent[]> {
  const s = sinceIso(days);
  const q = (sql: string) => safe(() => rows<JourneyEvent>(db, sql, [t, s]), []);
  const parts = await Promise.all([
    q("SELECT created_at at, name client, contact, 'клиент создан' event, created_from detail FROM clients WHERE tenant_id=?1 AND created_at>=?2"),
    q("SELECT c.created_at at, COALESCE(cl.name,'аноним') client, COALESCE(cl.contact,'') contact, 'начат диалог' event, c.channel||' · '||c.locale||' · '||c.source detail FROM conversations c LEFT JOIN clients cl ON cl.id=c.client_id WHERE c.tenant_id=?1 AND c.created_at>=?2"),
    q("SELECT a.created_at at, cl.name client, cl.contact, 'запись создана' event, a.status||' · визит '||a.start_at||' · '||a.source detail FROM appointments a JOIN clients cl ON cl.id=a.client_id WHERE a.tenant_id=?1 AND a.status<>'held' AND a.created_at>=?2"),
    q("SELECT h.changed_at at, cl.name client, cl.contact, 'статус клиента' event, h.to_status detail FROM client_status_history h JOIN clients cl ON cl.id=h.client_id WHERE h.tenant_id=?1 AND h.changed_at>=?2"),
    q("SELECT g.granted_at at, cl.name client, cl.contact, 'согласие: '||g.purpose event, g.channel||' · '||g.policy_version detail FROM consents g JOIN clients cl ON cl.id=g.client_id WHERE g.tenant_id=?1 AND g.granted_at>=?2"),
    q("SELECT g.withdrawn_at at, cl.name client, cl.contact, 'согласие отозвано: '||g.purpose event, g.channel detail FROM consents g JOIN clients cl ON cl.id=g.client_id WHERE g.tenant_id=?1 AND g.withdrawn_at>=?2"),
    q("SELECT lm.processed_at at, cl.name client, cl.contact, 'сообщение: '||nt.kind event, nt.channel||' · '||lm.mode||COALESCE(' · '||lm.skip_reason,'')||' · «'||COALESCE(lm.subject,'')||'»' detail FROM lifecycle_messages lm JOIN notifications nt ON nt.id=lm.notification_id JOIN appointments a ON a.id=nt.appointment_id JOIN clients cl ON cl.id=a.client_id WHERE lm.tenant_id=?1 AND lm.processed_at>=?2"),
    q("SELECT me.at at, cl.name client, cl.contact, 'доставка: '||me.status event, nt.kind detail FROM message_events me JOIN notifications nt ON nt.id=me.notification_id JOIN appointments a ON a.id=nt.appointment_id JOIN clients cl ON cl.id=a.client_id WHERE me.tenant_id=?1 AND me.at>=?2"),
    q("SELECT sp.created_at at, COALESCE(cl.name,'—') client, sp.contact_norm contact, 'не писать: '||sp.reason event, sp.scope detail FROM suppressions sp LEFT JOIN clients cl ON cl.tenant_id=sp.tenant_id AND cl.contact_norm=sp.contact_norm WHERE sp.tenant_id=?1 AND sp.created_at>=?2"),
    q("SELECT c.created_at at, cl.name client, cl.contact, 'жалоба' event, c.body detail FROM complaints c JOIN clients cl ON cl.id=c.client_id WHERE c.tenant_id=?1 AND c.created_at>=?2"),
    q("SELECT r.created_at at, cl.name client, cl.contact, 'оценка визита' event, r.rating||'/5 '||r.body detail FROM reviews r JOIN clients cl ON cl.id=r.client_id WHERE r.tenant_id=?1 AND r.created_at>=?2"),
    q("SELECT rf.created_at at, f.name client, f.contact, 'пришёл по приглашению' event, 'от '||r.name||' · '||rf.status detail FROM referrals rf JOIN clients f ON f.id=rf.friend_client_id JOIN clients r ON r.id=rf.referrer_client_id WHERE rf.tenant_id=?1 AND rf.created_at>=?2"),
  ]);
  return parts.flat().sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
}
export async function unsubscribes(db: Db, t: string, days: number) {
  return safe(() => rows<{ at: string; contact: string; reason: string; scope: string }>(db, "SELECT created_at at, contact_norm contact, reason, scope FROM suppressions WHERE tenant_id=?1 AND created_at>=?2 ORDER BY created_at DESC", [t, sinceIso(days)]), []);
}

const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
const cell = (v: unknown) => { const s = String(v ?? ""); return q(/^[=+\-@\t]/.test(s) ? "'" + s : s); };
export function journeyCsv(ev: JourneyEvent[]): string {
  return "﻿" + ["at,client,contact,event,detail", ...ev.map((e) => [e.at, e.client, e.contact, e.event, e.detail].map(cell).join(","))].join("\n");
}

const TABLES = ["clients", "consents", "appointments", "notifications", "lifecycle_messages", "message_events", "suppressions", "conversations", "handoffs", "complaints", "reviews", "referrals", "loyalty_ledger", "jobs", "ai_usage", "client_state", "client_status_history", "waitlist", "services"];
const HIDE = new Set(["manage_token", "idempotency_key"]);
/** Все сырые данные салона одним файлом для передачи помощнику-аналитику. Секретов и ссылок управления записью здесь нет. */
export async function fullDump(db: Db, t: string) {
  const out: Record<string, unknown[]> = {};
  for (const name of TABLES) {
    const r = await safe(() => rows<Record<string, unknown>>(db, `SELECT * FROM ${name} WHERE tenant_id=?1 LIMIT 50000`, [t]), []);
    out[name] = r.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !HIDE.has(k))));
  }
  out.messages = await safe(() => rows<Record<string, unknown>>(db, "SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.tenant_id=?1 LIMIT 100000", [t]), []);
  return out;
}
