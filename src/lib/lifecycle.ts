import { getClientRebook, getServiceRebook, rebookDays } from "@/lib/service-rebook";
import { nowIso, one, rows, uuid, auditStmt, type Db } from "./db";
import { MockTransport, getTransportFor, liveSendRequested, type MessageTransport } from "./transport";
import { SITE_URL } from "./seo";
import { greeting, visitParts } from "./voice";
import { getProfile, profileVars } from "./tenant-profile";
import type { Loc } from "./i18n";
import { IS_MARKETING, PREVIEW_LINK, render, type MsgKind } from "./lifecycle-templates";
import { isSuppressed } from "./suppression";
import { unsubscribeUrl, UNSUB_FOOTER } from "./unsubscribe";
import { gateTransport } from "./outbound-gate";
import { claimSend, deferSend, isTransientError, MAX_ATTEMPTS } from "./send-lease";
import { recordDelivery } from "./delivery";
import { formatLocal, localParts, zonedToUtc, addLocalDays } from "./tz";

/** Сообщения жизненного цикла. По умолчанию ПРОБНЫЙ режим: тексты формируются и сохраняются, наружу ничего не уходит.
 *  Реальная отправка включается только флагом LIFECYCLE_SEND=1 и настроенным провайдером почты. */
import { REMINDER_KINDS } from "./reminders";
import { getPolicies } from "./policies";
import { referralCode } from "./loyalty";
import { pickChannel, telegramTransportFor } from "./telegram";
/** Ускоренный тестовый режим: сроки в минутах после конца визита. Только для проверки цепочки, выключается переключателем в настройках. */
export const TEST_TIMING_MIN = { followup: 15, review_request: 30, rebook: 120, referral_invite: 180 } as const;
export const LIFECYCLE_KINDS: MsgKind[] = [...REMINDER_KINDS, "followup", "rebook", "review_request", "referral_invite"];
const KINDS_SQL = LIFECYCLE_KINDS.map((k) => `'${k}'`).join(",");
const isReminder = (k: string) => (REMINDER_KINDS as string[]).includes(k) || k === "booking_confirmation"; // подтверждение, как напоминание, идёт только по действующей будущей записи
export const FOLLOWUP_AFTER_H = 24;
export const REBOOK_AFTER_DAYS = 28;
export const QUIET_FROM_H = 20, QUIET_TO_H = 9; // тихие часы по Дублину: с 20:00 до 09:00 не отправляем

const startMs = (iso: string) => new Date(iso).getTime();
export const inQuietHours = (ms: number) => { const h = localParts(ms).h; return h >= QUIET_FROM_H || h < QUIET_TO_H; };
/** Сдвигает момент отправки на ближайшие 09:00, если он попал на тихие часы */
export function toSendWindow(ms: number): number {
  if (!inQuietHours(ms)) return ms;
  const p = localParts(ms);
  const day = p.h >= QUIET_FROM_H ? addLocalDays(p.y, p.mo, p.d, 1) : { y: p.y, mo: p.mo, d: p.d };
  const z = zonedToUtc(day.y, day.mo, day.d, QUIET_TO_H, 0);
  return z.status === "ok" ? z.utcMs : ms + 3600000;
}

export type RunOpts = { nowMs: number; assumeVisits?: boolean; send?: boolean };
export type RunResult = { planned: number; simulated: number; sent: number; failed: number; skipped: number; waiting: number; ready: boolean };

async function tableReady(db: Db) { try { await rows(db, "SELECT 1 FROM lifecycle_messages LIMIT 1"); return true; } catch { return false; } }

/** Создаёт недостающие задачи «как прошёл визит» и «повторный визит» и снимает задачи по неактивным записям. Повторный вызов ничего не дублирует. */
export async function planLifecycle(db: Db, tenantId: string, o: RunOpts): Promise<number> {
  const now = new Date(o.nowMs).toISOString();
  await db.run(`UPDATE notifications SET status='cancelled' WHERE tenant_id=?1 AND status='queued' AND kind IN (${KINDS_SQL})
    AND appointment_id IN (SELECT id FROM appointments WHERE tenant_id=?1 AND status IN ('cancelled','no_show','held'))`, [tenantId]);
  const done = o.assumeVisits ? "('completed','confirmed')" : "('completed')";
  const appts = await rows<{ id: string; end_at: string; service_id: string; client_id: string }>(db, `SELECT id,end_at,service_id,client_id FROM appointments WHERE tenant_id=?1 AND client_id IS NOT NULL AND status IN ${done} AND end_at <= ?2 AND end_at > ?3`,
    [tenantId, o.assumeVisits ? new Date(o.nowMs + 40 * 86400000).toISOString() : now, new Date(o.nowMs - 90 * 86400000).toISOString()]);
  let n = 0;
  const pol = (await getPolicies(db, tenantId)).values;
  const perSvc = await getServiceRebook(db, tenantId), perClient = await getClientRebook(db, tenantId);
  for (const a of appts) {
    const plan: [MsgKind, number][] = pol.test_mode
      ? (Object.entries(TEST_TIMING_MIN) as [MsgKind, number][]).map(([k, m]) => [k, startMs(a.end_at) + m * 60000])
      : [["followup", startMs(a.end_at) + pol.followup_after_hours * 3600000], ["rebook", startMs(a.end_at) + (perClient.get(a.client_id) ?? rebookDays(perSvc, a.service_id, pol.rebook_after_days)) * 86400000],
         ["review_request", startMs(a.end_at) + (pol.followup_after_hours + 24) * 3600000], ["referral_invite", startMs(a.end_at) + (pol.followup_after_hours + 48) * 3600000]];
    for (const [kind, due] of plan) {
      // отзыв и приглашение друзей имеют смысл только вскоре после визита: по давним визитам их не задним числом
      if ((kind === "review_request" || kind === "referral_invite") && due < o.nowMs - 86400000) continue;
      const r = await db.run(`INSERT INTO notifications(id,tenant_id,appointment_id,kind,status,scheduled_for,created_at)
        SELECT ?1,?2,?3,?4,'queued',?5,?6 WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE appointment_id=?3 AND kind=?4 AND status<>'cancelled')`,
        [uuid(), tenantId, a.id, kind, new Date(pol.test_mode ? due : toSendWindow(due)).toISOString(), now]);
      n += r.changes;
    }
  }
  return n;
}

type Job = { id: string; kind: MsgKind; appointment_id: string; scheduled_for: string };

export async function runLifecycle(db: Db, tenantId: string, o: RunOpts): Promise<RunResult> {
  const res: RunResult = { planned: 0, simulated: 0, sent: 0, failed: 0, skipped: 0, waiting: 0, ready: true };
  if (!(await tableReady(db))) return { ...res, ready: false };
  res.planned = await planLifecycle(db, tenantId, o);
  const pol = (await getPolicies(db, tenantId)).values;
  const jobs = await rows<Job>(db, `SELECT id,kind,appointment_id,scheduled_for FROM notifications n WHERE tenant_id=?1 AND ((status='queued' AND kind IN (${KINDS_SQL}) AND scheduled_for <= ?2)
      OR (kind='booking_confirmation' AND status='not_configured' AND created_at > ?3 AND NOT EXISTS (SELECT 1 FROM lifecycle_messages m WHERE m.notification_id=n.id))) ORDER BY scheduled_for LIMIT 200`,
    [tenantId, new Date(o.nowMs).toISOString(), new Date(o.nowMs - 3 * 86400000).toISOString()]);
  const testMode = pol.test_mode === 1;
  for (const j of jobs) {
    const c = await one<{ status: string; start_at: string; manage_token: string; appt_locale: string; name: string; contact: string; preferred_locale: string; client_id: string; title_i18n: Record<string, string>; salon: string }>(db,
      `SELECT a.status,a.start_at,a.manage_token,a.locale appt_locale,c.name,c.contact,c.preferred_locale,c.id client_id,s.title_i18n,t.name salon
       FROM appointments a JOIN clients c ON c.id=a.client_id JOIN services s ON s.id=a.service_id JOIN tenants t ON t.id=a.tenant_id WHERE a.id=?1 AND a.tenant_id=?2`, [j.appointment_id, tenantId]);
    const finish = async (status: "cancelled" | "not_configured" | "sent" | "failed", mode: "skipped" | "simulated" | "sent" | "failed", extra: { reason?: string; subject?: string; body?: string; locale?: string; error?: string }) => {
      const r = await db.run("UPDATE notifications SET status=?1,error=?2 WHERE id=?3 AND tenant_id=?4 AND (status='queued' OR (kind='booking_confirmation' AND status='not_configured' AND NOT EXISTS (SELECT 1 FROM lifecycle_messages m WHERE m.notification_id=?3)))", [status, extra.error ?? extra.reason ?? null, j.id, tenantId]);
      if (r.changes !== 1) return; // уже обработано другим запуском
      await db.run("INSERT INTO lifecycle_messages(notification_id,tenant_id,locale,subject,body,mode,skip_reason,processed_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        [j.id, tenantId, extra.locale ?? "en", extra.subject ?? null, extra.body ?? null, mode, extra.reason ?? null, nowIso()]);
      if (mode === "skipped") res.skipped++; else if (mode === "simulated") res.simulated++; else if (mode === "sent") res.sent++; else res.failed++;
    };
    if (!c) { await finish("cancelled", "skipped", { reason: "appointment_missing" }); continue; }
    const visitDone = c.status === "completed" || (o.assumeVisits && c.status === "confirmed");
    const okStatus = isReminder(j.kind) ? c.status === "confirmed" || c.status === "requested" : visitDone;
    if (!okStatus) { await finish("cancelled", "skipped", { reason: "appointment_not_active" }); continue; }
    if (isReminder(j.kind) && startMs(c.start_at) <= o.nowMs) { await finish("cancelled", "skipped", { reason: "visit_already_started" }); continue; }
    const route = await pickChannel(db, tenantId, c.client_id, c.contact, j.kind);
    if (!route) { await finish("cancelled", "skipped", { reason: "contact_not_email" }); continue; }
    const cons = async (p: "service" | "marketing") => !!(await one(db, "SELECT 1 FROM consents WHERE client_id=?1 AND tenant_id=?2 AND purpose=?3 AND withdrawn_at IS NULL LIMIT 1", [c.client_id, tenantId, p]));
    if (!(await cons("service"))) { await finish("cancelled", "skipped", { reason: "no_service_consent" }); continue; }
    if (IS_MARKETING[j.kind] && !(await cons("marketing"))) { await finish("cancelled", "skipped", { reason: "no_marketing_consent" }); continue; }
    // Открытая жалоба: «как прошла процедура», отзыв, приглашение друзей и «повторный визит» стоят, пока жалоба не решена (служебные напоминания идут)
    if (!isReminder(j.kind) && (await one(db, "SELECT 1 x FROM complaints WHERE client_id=?1 AND tenant_id=?2 AND status='open' LIMIT 1", [c.client_id, tenantId]).catch(() => null))) { res.waiting++; continue; }
    if (await isSuppressed(db, tenantId, c.contact, !!IS_MARKETING[j.kind])) { await finish("cancelled", "skipped", { reason: "suppressed" }); await recordDelivery(db, tenantId, j.id, "suppressed"); continue; }
    if (j.kind !== "booking_confirmation" && !testMode && inQuietHours(o.nowMs)) { res.waiting++; continue; } // подождёт утра (в тестовом режиме и для подтверждения записи тихих часов нет)
    const loc = c.appt_locale || c.preferred_locale || "en";
    const lc: Loc = loc === "ru" || loc === "uk" ? loc : "en";
    const pv = profileVars(await getProfile(db, tenantId), lc), gr = greeting(o.nowMs, lc), vp = visitParts(startMs(c.start_at), lc);
    const base = { name: c.name, salon: c.salon, service: c.title_i18n?.[loc] ?? c.title_i18n?.en ?? "", when: formatLocal(startMs(c.start_at), loc),
      part: gr.part, partLc: gr.partLc, on: vp.on, date: vp.date, time: vp.time, master: pv.master, master_gen: pv.master_gen, master_dat: pv.master_dat, master_ins: pv.master_ins, bookUrl: `${SITE_URL}/${lc}` };
    const seed = c.client_id;
    // Живая отправка только через getTransportFor (несколько замков и тестовый список), иначе имитация
    const code = j.kind === "referral_invite" ? await referralCode(db, tenantId, c.client_id) : null;
    if (j.kind === "referral_invite" && !code) { await finish("cancelled", "skipped", { reason: "no_referral_code" }); continue; }
    const preview = render(j.kind, loc, { ...base, manageUrl: PREVIEW_LINK, refUrl: "[личная ссылка]", bookUrl: "[ссылка на запись]" }, seed);
    const tf0 = !o.send ? { transport: new MockTransport("preview_run") as MessageTransport, from: undefined, replyTo: undefined }
      : route.channel === "telegram" ? { transport: await telegramTransportFor(db, tenantId), from: undefined, replyTo: undefined }
      : await getTransportFor(db, tenantId, route.to);
    const tf = await gateTransport(db, tenantId, route.channel, route.to, tf0);
    const real = tf.transport.name === "resend" || tf.transport.name === "telegram" ? render(j.kind, loc, { ...base, manageUrl: `${SITE_URL}/${loc}/manage/${j.appointment_id}?token=${c.manage_token}`, refUrl: `${SITE_URL}/${loc}?ref=${code ?? ""}` }, seed) : preview;
    const unsub = IS_MARKETING[j.kind] && route.channel === "email" && tf.transport.name === "resend" ? unsubscribeUrl(tenantId, route.to) : undefined;
    // R0-05: занимаем задачу до отправки (параллельный запуск её пропустит); при временном сбое ждём и повторяем с тем же ключом
    let attempt = 1;
    if (tf.transport.name !== "mock") {
      const lease = await claimSend(db, j.id, o.nowMs);
      if (!lease) { res.waiting++; continue; }
      attempt = lease.attempt;
    }
    const out = await tf.transport.send({ tenantId, to: route.to, subject: real.subject, body: unsub ? `${real.body}\n\n${UNSUB_FOOTER[lc]}${unsub}` : real.body, unsubscribeUrl: unsub, kind: j.kind, idempotencyKey: j.id, notificationId: j.id, from: tf.from, replyTo: tf.replyTo, buttons: replyButtons(j.kind) });
    if (out.status === "sent") { await recordDelivery(db, tenantId, j.id, "sent", out.providerId); await finish("sent", "sent", { locale: loc, subject: preview.subject, body: preview.body }); }
    else if (out.status === "failed") {
      if (isTransientError(out.error) && attempt < MAX_ATTEMPTS) { await deferSend(db, j.id, o.nowMs, attempt); res.waiting++; continue; }
      await recordDelivery(db, tenantId, j.id, "failed", out.error); await finish("failed", "failed", { locale: loc, error: `${out.error ?? "delivery_failed"} (попыток: ${attempt})` });
    }
    else await finish("not_configured", "simulated", { locale: loc, subject: preview.subject, body: preview.body, ...(o.send && liveSendRequested() && out.blockedBy ? { reason: out.blockedBy } : {}) });
  }
  await db.batch([auditStmt(tenantId, "owner", "lifecycle.run", o.send ? "send" : "simulation", { jobs: jobs.length, ...res })]);
  return res;
}

/** Кнопки ответа в Telegram: «как ощущения» (1–3) и оценка визита (1–5). В письме клиент отвечает цифрой. */
const replyButtons = (kind: string) => kind === "followup" ? [{ label: "1", data: "f:1" }, { label: "2", data: "f:2" }, { label: "3", data: "f:3" }]
  : kind === "review_request" ? [1, 2, 3, 4, 5].map((n) => ({ label: String(n), data: `r:${n}` })) : undefined;
