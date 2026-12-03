"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { BookingError, createBooking, ownerCancelBooking, ownerRescheduleBooking, ownerSetStatus, type OwnerStatus } from "@/lib/booking";
import { zonedToUtc } from "@/lib/tz";
import { ownerTenant } from "@/lib/auth";
import { audit, getDb, nowIso } from "@/lib/db";
import { publishKnowledge } from "@/lib/seed";

async function guard() {
  const t = await ownerTenant();
  if (!t) throw new Error("unauthorized");
  return { tenantId: t.id, db: await getDb() };
}

export async function toggleAutomation(fd: FormData) {
  const { tenantId, db } = await guard();
  const key = String(fd.get("key"));
  await db.run("UPDATE automations SET enabled = 1 - enabled WHERE tenant_id=?1 AND key=?2", [tenantId, key]);
  await audit(db, tenantId, "owner", "automation.toggle", key);
  revalidatePath("/owner/marketing");
}
export async function resolveHandoff(fd: FormData) {
  const { tenantId, db } = await guard();
  const ids = String(fd.get("ids") ?? fd.get("id")).split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x));
  for (const id of ids.slice(0, 200)) await db.run("UPDATE handoffs SET status='resolved' WHERE id=?1 AND tenant_id=?2", [id, tenantId]);
  await audit(db, tenantId, "owner", "handoff.resolve", ids[0] ?? "", { n: ids.length });
  revalidatePath("/owner/ai");
}
export async function saveDraft(fd: FormData) {
  const { tenantId, db } = await guard();
  const text = String(fd.get("text") ?? "").trim().slice(0, 2000);
  if (!text) return;
  await db.run("UPDATE knowledge_articles SET draft_answer=?1, updated_at=?4 WHERE id=?2 AND tenant_id=?3", [text, String(fd.get("id")), tenantId, nowIso()]);
  await audit(db, tenantId, "owner", "kb.draft", String(fd.get("id")));
  revalidatePath("/owner/ai");
}
export async function approveDraft(fd: FormData) {
  const { tenantId, db } = await guard();
  await db.run("UPDATE knowledge_articles SET answer=draft_answer, draft_answer=NULL, status='approved', approved_by='owner', updated_at=?3 WHERE id=?1 AND tenant_id=?2 AND draft_answer IS NOT NULL", [String(fd.get("id")), tenantId, nowIso()]);
  await audit(db, tenantId, "owner", "kb.approve", String(fd.get("id")));
  revalidatePath("/owner/ai");
}
export async function publishVersion() {
  const { tenantId, db } = await guard();
  const v = await publishKnowledge(db, tenantId, "owner");
  await audit(db, tenantId, "owner", "kb.publish", String(v));
  revalidatePath("/owner/ai");
}
export async function activateVersion(fd: FormData) {
  const { tenantId, db } = await guard();
  const v = Number(fd.get("version"));
  await db.run("UPDATE knowledge_versions SET active=(version=?2) WHERE tenant_id=?1", [tenantId, v]);
  await audit(db, tenantId, "owner", "kb.rollback", String(v));
  revalidatePath("/owner/ai");
}

/* ---------- Расписание: всё, что мастер задаёт сам ---------- */
const toMin = (v: FormDataEntryValue | null): number | null => {
  const m = String(v ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  return h <= 24 && mi <= 59 && h * 60 + mi <= 1440 ? h * 60 + mi : null;
};
const back = (code: string) => redirect(`/owner/schedule?m=${code}`);
const activeStaff = (db: Awaited<ReturnType<typeof getDb>>, tenantId: string) => db.all<{ id: string }>("SELECT id FROM staff WHERE tenant_id=?1 AND active=1", [tenantId]);

async function writeWeekly(db: Awaited<ReturnType<typeof getDb>>, tenantId: string, rules: { wd: number; a: number; b: number }[]) {
  const staff = await activeStaff(db, tenantId);
  const stmts: { sql: string; params: (string | number)[] }[] = [{ sql: "DELETE FROM availability_rules WHERE tenant_id=?1", params: [tenantId] }];
  for (const st of staff) for (const r of rules) stmts.push({ sql: "INSERT INTO availability_rules(id,tenant_id,staff_id,weekday,start_min,end_min) VALUES (?1,?2,?3,?4,?5,?6)", params: [crypto.randomUUID(), tenantId, st.id, r.wd, r.a, r.b] });
  await db.batch(stmts);
}
export async function saveWeekly(fd: FormData) {
  const { tenantId, db } = await guard();
  const rules: { wd: number; a: number; b: number }[] = [];
  for (let wd = 0; wd < 7; wd++) {
    if (fd.get(`on${wd}`) !== "1") continue;
    for (const n of ["1", "2"]) {
      const a = toMin(fd.get(`a${wd}_${n}`)), b0 = toMin(fd.get(`b${wd}_${n}`));
      if (a == null || b0 == null) { if (n === "1") back("bad_time"); continue; }
      const b = b0 === 0 && a > 0 ? 1440 : b0;
      if (b <= a) back("bad_time");
      rules.push({ wd, a, b });
    }
  }
  await writeWeekly(db, tenantId, rules);
  await audit(db, tenantId, "owner", "schedule.weekly", String(rules.length));
  revalidatePath("/owner/schedule"); back("saved");
}
export async function applyDefaultSchedule() {
  const { tenantId, db } = await guard();
  await writeWeekly(db, tenantId, [1, 2, 3, 4, 5].map((wd) => ({ wd, a: 480, b: 1020 })));
  try { await db.run("INSERT INTO schedule_settings(tenant_id,step_min,min_notice_min,horizon_days) VALUES (?1,60,0,183) ON CONFLICT(tenant_id) DO UPDATE SET step_min=60,min_notice_min=0,horizon_days=183", [tenantId]); } catch { /* таблицы настроек ещё нет: работают значения по умолчанию */ }
  await audit(db, tenantId, "owner", "schedule.defaults");
  revalidatePath("/owner/schedule"); back("defaults");
}
export async function saveSettings(fd: FormData) {
  const { tenantId, db } = await guard();
  const step = Math.round(Number(fd.get("step"))), notice = Math.round(Number(fd.get("notice"))), horizon = Math.round(Number(fd.get("horizon")));
  if (!(step >= 5 && step <= 240) || !(notice >= 0 && notice <= 60 * 24 * 30) || !(horizon >= 1 && horizon <= 366)) back("bad_value");
  try { await db.run("INSERT INTO schedule_settings(tenant_id,step_min,min_notice_min,horizon_days) VALUES (?1,?2,?3,?4) ON CONFLICT(tenant_id) DO UPDATE SET step_min=?2,min_notice_min=?3,horizon_days=?4", [tenantId, step, notice, horizon]); }
  catch { back("migration"); }
  await audit(db, tenantId, "owner", "schedule.settings", `${step}/${notice}/${horizon}`);
  revalidatePath("/owner/schedule"); back("saved");
}
export async function addException(fd: FormData) {
  const { tenantId, db } = await guard();
  const day = String(fd.get("day") ?? ""), kind = String(fd.get("kind"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !["closed", "open"].includes(kind)) back("bad_value");
  let a = toMin(fd.get("from")), b = toMin(fd.get("to"));
  if (kind === "open" && (a == null || b == null)) back("bad_time");
  if (a == null || b == null) { a = null; b = null; } else { if (b === 0 && a > 0) b = 1440; if (b <= a) back("bad_time"); }
  try { await db.run("INSERT INTO schedule_exceptions(id,tenant_id,day,kind,start_min,end_min,note,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)", [crypto.randomUUID(), tenantId, day, kind, a, b, String(fd.get("note") ?? "").slice(0, 120) || null, nowIso()]); }
  catch { back("migration"); }
  await audit(db, tenantId, "owner", "schedule.exception.add", `${kind} ${day}`);
  revalidatePath("/owner/schedule"); back("saved");
}
export async function deleteException(fd: FormData) {
  const { tenantId, db } = await guard();
  try { await db.run("DELETE FROM schedule_exceptions WHERE id=?1 AND tenant_id=?2", [String(fd.get("id")), tenantId]); } catch { back("migration"); }
  await audit(db, tenantId, "owner", "schedule.exception.delete", String(fd.get("id")));
  revalidatePath("/owner/schedule"); back("saved");
}
export async function saveService(fd: FormData) {
  const { tenantId, db } = await guard();
  const dur = Math.round(Number(fd.get("duration"))), buf = Math.round(Number(fd.get("buffer")));
  if (!(dur >= 5 && dur <= 720) || !(buf >= 0 && buf <= 240)) back("bad_value");
  await db.run("UPDATE services SET duration_min=?1, buffer_min=?2 WHERE id=?3 AND tenant_id=?4", [dur, buf, String(fd.get("id")), tenantId]);
  await audit(db, tenantId, "owner", "service.timing", String(fd.get("id")));
  revalidatePath("/owner/schedule"); back("saved");
}
/** Мастер сам ставит клиента на любой день и время (воскресенье, 17:15, поздний вечер): без проверки по рабочим часам, занятость защищена */
export async function manualBooking(fd: FormData) {
  const { tenantId, db } = await guard();
  const day = String(fd.get("day") ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/), min = toMin(fd.get("time"));
  if (!day || min == null || min >= 1440) back("bad_time");
  const z = zonedToUtc(+day![1], +day![2], +day![3], Math.floor(min! / 60), min! % 60);
  if (z.status !== "ok") back("bad_time");
  let code = "booked";
  try {
    await createBooking(db, {
      tenantId, serviceId: String(fd.get("service")), startsAtUtc: new Date((z as { utcMs: number }).utcMs).toISOString(),
      client: { name: String(fd.get("name") ?? ""), contact: String(fd.get("contact") ?? ""), locale: "ru" },
      idempotencyKey: crypto.randomUUID(), consentService: fd.get("consent") === "1", source: fd.get("test") === "1" ? { channel: "owner", test: "1" } : { channel: "owner" }, ownerOverride: true,
    });
  } catch (e) { code = e instanceof BookingError ? (e.code === "slot_taken" ? "taken" : e.code === "invalid" ? "bad_client" : "error") : "error"; }
  revalidatePath("/owner/schedule"); back(code);
}

/* ---------- Записи: подтвердить, перенести, отменить, отметить визит ---------- */
const safeBack = (v: FormDataEntryValue | null) => { const s = String(v ?? ""); return /^\/owner\/[A-Za-z0-9\/?=&%._-]*$/.test(s) ? s : ""; };
const apptBackOf = (fd: FormData, id: string, code: string) => { const b = safeBack(fd.get("back")); redirect(`/owner/appointments/${id}?m=${code}${b ? `&back=${encodeURIComponent(b)}` : ""}`); };
export async function setApptStatus(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id")), status = String(fd.get("status")) as OwnerStatus;
  if (!["confirmed", "completed", "no_show"].includes(status)) apptBackOf(fd, id, "error");
  let code = "saved";
  try { await ownerSetStatus(db, { tenantId, id, status }); } catch { code = "error"; }
  revalidatePath("/owner/appointments"); apptBackOf(fd, id, code);
}
export async function cancelAppt(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id"));
  let code = "cancelled";
  try { await ownerCancelBooking(db, tenantId, id); } catch { code = "error"; }
  revalidatePath("/owner/appointments"); apptBackOf(fd, id, code);
}
export async function rescheduleAppt(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id"));
  const day = String(fd.get("day") ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/), min = toMin(fd.get("time"));
  if (!day || min == null || min >= 1440) apptBackOf(fd, id, "bad_time");
  const z = zonedToUtc(+day![1], +day![2], +day![3], Math.floor(min! / 60), min! % 60);
  if (z.status !== "ok") apptBackOf(fd, id, "bad_time");
  let code = "moved";
  try { await ownerRescheduleBooking(db, { tenantId, id, newStartUtc: new Date((z as { utcMs: number }).utcMs).toISOString() }); }
  catch (e) { code = e instanceof BookingError && e.code === "slot_taken" ? "taken" : "error"; }
  revalidatePath("/owner/appointments"); apptBackOf(fd, id, code);
}

/** Правила услуги: дни недели, окно начала, лимит в день, подготовка до записи (миграция 0005) */
export async function saveServiceRules(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id"));
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => fd.get(`d${d}`) === "1");
  const a = toMin(fd.get("earliest")), b0 = toMin(fd.get("latest"));
  const b = b0 === 0 && a != null && a > 0 ? 1440 : b0;
  const maxRaw = String(fd.get("max") ?? "").trim(), max = maxRaw === "" ? null : Math.round(Number(maxRaw));
  const before = Math.round(Number(fd.get("before") || 0));
  if (days.length === 0 || (a != null && b != null && b <= a) || (max != null && !(max >= 1 && max <= 50)) || !(before >= 0 && before <= 240)) back("bad_value");
  try {
    await db.run("INSERT INTO service_rules(service_id,tenant_id,weekdays,earliest_min,latest_min,max_per_day,buffer_before_min,updated_at) SELECT ?1,?2,?3,?4,?5,?6,?7,?8 WHERE EXISTS (SELECT 1 FROM services WHERE id=?1 AND tenant_id=?2) ON CONFLICT(service_id) DO UPDATE SET weekdays=?3,earliest_min=?4,latest_min=?5,max_per_day=?6,buffer_before_min=?7,updated_at=?8",
      [id, tenantId, days.join(","), a, b, max, before, nowIso()]);
  } catch { back("migration"); }
  await audit(db, tenantId, "owner", "service.rules", id);
  revalidatePath("/owner/schedule"); back("saved");
}

const backCal = (code: string) => redirect(`/owner/calendar?m=${code}#waitlist`);
/** Лист ожидания: только запись в список, клиенту ничего не отправляется */
export async function addWaitlist(fd: FormData) {
  const { tenantId, db } = await guard();
  const name = String(fd.get("name") ?? "").trim().slice(0, 100), contact = String(fd.get("contact") ?? "").trim().slice(0, 120);
  const from = String(fd.get("from") ?? ""), to = String(fd.get("to") ?? "");
  const okDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!name || !contact || !okDay(from) || !okDay(to) || to < from || fd.get("consent") !== "1") backCal("wl_bad");
  let ok = true;
  try {
    await db.run("INSERT INTO waitlist(id,tenant_id,service_id,client_name,contact,day_from,day_to,note,consent_contact,created_at) SELECT ?1,?2,?3,?4,?5,?6,?7,?8,1,?9 WHERE EXISTS (SELECT 1 FROM services WHERE id=?3 AND tenant_id=?2)",
      [crypto.randomUUID(), tenantId, String(fd.get("service")), name, contact, from, to, String(fd.get("note") ?? "").slice(0, 200) || null, nowIso()]);
  } catch { ok = false; }
  if (!ok) backCal("wl_migration");
  await audit(db, tenantId, "owner", "waitlist.add", `${from}..${to}`);
  revalidatePath("/owner/calendar"); backCal("wl_added");
}
export async function setWaitlistStatus(fd: FormData) {
  const { tenantId, db } = await guard();
  const st = String(fd.get("status"));
  if (!["waiting", "offered", "booked", "removed"].includes(st)) backCal("wl_bad");
  await db.run("UPDATE waitlist SET status=?1 WHERE id=?2 AND tenant_id=?3", [st, String(fd.get("id")), tenantId]);
  await audit(db, tenantId, "owner", "waitlist.status", `${String(fd.get("id"))} ${st}`);
  revalidatePath("/owner/calendar"); backCal("wl_saved");
}

/** Пробный прогон сообщений на выбранную дату. Ничего не отправляет клиентам. */
export async function runLifecycleSimulation(fd: FormData) {
  const { tenantId, db } = await guard();
  const m = String(fd.get("at") ?? "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) redirect("/owner/messages?m=bad_date");
  const z = zonedToUtc(+m![1], +m![2], +m![3], +m![4], +m![5]);
  if (z.status !== "ok") redirect("/owner/messages?m=bad_date");
  const { runLifecycle } = await import("@/lib/lifecycle");
  const r = await runLifecycle(db, tenantId, { nowMs: (z as { utcMs: number }).utcMs, assumeVisits: fd.get("assume") === "1" });
  if (!r.ready) redirect("/owner/messages?m=migration");
  revalidatePath("/owner/messages");
  redirect(`/owner/messages?m=ran&p=${r.planned}&s=${r.simulated}&k=${r.skipped}&w=${r.waiting}`);
}
/** Вернуть пробные сообщения в очередь, чтобы проиграть сценарий заново */
export async function resetLifecycleSimulation() {
  const { tenantId, db } = await guard();
  try {
    await db.batch([
      { sql: "UPDATE notifications SET status='queued', error=NULL WHERE tenant_id=?1 AND id IN (SELECT notification_id FROM lifecycle_messages WHERE tenant_id=?1 AND mode IN ('simulated','skipped'))", params: [tenantId] },
      { sql: "DELETE FROM lifecycle_messages WHERE tenant_id=?1 AND mode IN ('simulated','skipped')", params: [tenantId] },
    ]);
  } catch { redirect("/owner/messages?m=migration"); }
  await audit(db, tenantId, "owner", "lifecycle.reset");
  revalidatePath("/owner/messages");
  redirect("/owner/messages?m=reset");
}

/** Правила бизнеса: сохраняет только изменённые значения, каждое пишется в историю */
export async function savePolicies(fd: FormData) {
  const { tenantId, db } = await guard();
  const { getPolicies, setPolicy, POLICY_DEFS, POLICY_KEYS } = await import("@/lib/policies");
  const cur = await getPolicies(db, tenantId);
  if (!cur.persisted) redirect("/owner/settings?m=migration");
  let changed = 0, bad = 0;
  for (const k of POLICY_KEYS) {
    if (k === "test_mode") continue; // отдельный переключатель
    const d = POLICY_DEFS[k];
    const raw = d.kind === "bool" ? (fd.get(k) ? 1 : 0) : fd.get(k);
    if (raw === null || raw === "") continue;
    const r = await setPolicy(db, tenantId, k, raw, "owner");
    if (r.ok) changed++; else if (r.reason === "invalid") bad++;
  }
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=saved&n=${changed}&bad=${bad}`);
}

/** Одноразовый код (15 минут), которым мастер привязывает свой Telegram: отправить боту «/master КОД» */
export async function newTelegramCode() {
  const { tenantId, db } = await guard();
  const { makeOwnerLinkCode } = await import("@/lib/telegram");
  const code = await makeOwnerLinkCode(db, tenantId);
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=tg_code&code=${code}`);
}

/** Ускоренный тестовый режим: включить или выключить (выключение возвращает обычные сроки) */
export async function toggleTestMode(fd: FormData) {
  const { tenantId, db } = await guard();
  const { setTestMode } = await import("@/lib/policies");
  const on = String(fd.get("on")) === "1";
  const r = await setTestMode(db, tenantId, on, "owner");
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=${on ? "testmode_on" : "testmode_off"}&n=${r.requeued}`);
}

/** Куда слать уведомления мастеру (новая запись, визит закончился, ответ клиента, отзыв) */
export async function saveOwnerEmail(fd: FormData) {
  const { tenantId, db } = await guard();
  const { setOwnerEmail } = await import("@/lib/owner-alerts");
  const { setOwnerChannels } = await import("@/lib/telegram");
  const ok = await setOwnerEmail(db, tenantId, String(fd.get("email") ?? "")).catch(() => false);
  if (ok) await setOwnerChannels(db, tenantId, fd.get("ch_email") === "on", fd.get("ch_telegram") === "on");
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=${ok ? "owner_email" : "owner_email_bad"}`);
}

/** Пауза между клиентами 30 минут для всех услуг (по ТЗ v2.0) */
export async function setBufferAll(fd: FormData) {
  const { tenantId, db } = await guard();
  const min = Math.max(0, Math.min(120, Math.trunc(Number(fd.get("min") ?? 30)) || 0));
  await db.run("UPDATE services SET buffer_min=?2 WHERE tenant_id=?1", [tenantId, min]);
  await audit(db, tenantId, "owner", "services.buffer_all", String(min));
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=buffer&n=${min}`);
}

/** Карточка клиента: статус, канал, заметки, жалобы, отзывы */
async function clientAction(fd: FormData, fn: (g: { db: Awaited<ReturnType<typeof getDb>>; tenantId: string }, clientId: string) => Promise<boolean>, okKey: string) {
  const g = await guard();
  const clientId = String(fd.get("client"));
  if (!/^[0-9a-f-]{36}$/.test(clientId)) throw new Error("bad id");
  let ok = false, missing = false;
  try { ok = await fn(g, clientId); } catch { missing = true; }
  revalidatePath(`/owner/clients/${clientId}`);
  redirect(`/owner/clients/${clientId}?m=${missing ? "migration" : ok ? okKey : "bad"}`);
}
export async function saveClientStatus(fd: FormData) {
  const { setClientStatus } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }, id) => setClientStatus(db, tenantId, id, String(fd.get("status")) as never, String(fd.get("reason") ?? ""), "owner"), "status");
}
export async function saveClientChannel(fd: FormData) {
  const { setPreferredChannel } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }, id) => setPreferredChannel(db, tenantId, id, String(fd.get("channel")), "owner"), "channel");
}
export async function saveClientNote(fd: FormData) {
  const { addNote } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }, id) => addNote(db, tenantId, id, String(fd.get("category")), String(fd.get("body") ?? ""), "owner"), "note");
}
export async function saveComplaint(fd: FormData) {
  const { addComplaint } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }, id) => addComplaint(db, tenantId, id, String(fd.get("body") ?? ""), "owner"), "complaint");
}
export async function closeComplaint(fd: FormData) {
  const { resolveComplaint } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }) => resolveComplaint(db, tenantId, String(fd.get("id")), String(fd.get("resolution") ?? ""), "owner"), "resolved");
}
export async function saveReview(fd: FormData) {
  const { addReview } = await import("@/lib/client-model");
  await clientAction(fd, ({ db, tenantId }, id) => addReview(db, tenantId, id, Number(fd.get("rating")), String(fd.get("body") ?? ""), "owner"), "review");
}

/** Ответ мастера клиенту в его диалог */
export async function replyHandoff(fd: FormData) {
  const { tenantId, db } = await guard();
  const { replyToHandoff } = await import("@/lib/master-replies");
  const ok = await replyToHandoff(db, tenantId, String(fd.get("id")), String(fd.get("text") ?? ""), "owner");
  revalidatePath("/owner/ai");
  redirect(`/owner/ai?m=${ok ? "replied" : "bad"}`);
}

/** Запуск фоновых задач вручную (то же, что делает расписание) */
export async function runJobsNow() {
  const { tenantId, db } = await guard();
  const { runDueJobs } = await import("@/lib/jobs");
  const r = await runDueJobs(db, tenantId);
  revalidatePath("/owner/today");
  redirect(r.ready ? `/owner/today?m=jobs&n=${r.ran}&f=${r.failed}` : "/owner/today?m=jobs_migration");
}

/** Лояльность и VIP: решает только мастер */
const eur = (s: string) => { const m = s.trim().replace(",", ".").match(/^(-?)(\d{1,5})(?:\.(\d{1,2}))?$/); return m ? (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0") || 0)) : NaN; };
export async function saveLoyaltyRedeem(fd: FormData) {
  const { redeem } = await import("@/lib/loyalty");
  await clientAction(fd, async ({ db, tenantId }, id) => (await redeem(db, tenantId, id, eur(String(fd.get("amount") ?? "")), String(fd.get("reason") ?? ""), "owner")) === "ok", "loyalty");
}
export async function saveLoyaltyAdjust(fd: FormData) {
  const { adjust } = await import("@/lib/loyalty");
  await clientAction(fd, async ({ db, tenantId }, id) => (await adjust(db, tenantId, id, eur(String(fd.get("amount") ?? "")), String(fd.get("reason") ?? ""), "owner")) === "ok", "loyalty");
}
export async function saveVip(fd: FormData) {
  const { setVip } = await import("@/lib/loyalty");
  await clientAction(fd, ({ db, tenantId }, id) => setVip(db, tenantId, id, fd.get("on") === "1", String(fd.get("reason") ?? ""), "owner"), "vip");
}
export async function decideVip(fd: FormData) {
  const { tenantId, db } = await guard();
  const { decideVipRequest } = await import("@/lib/loyalty");
  const ok = await decideVipRequest(db, tenantId, String(fd.get("id")), fd.get("approve") === "1", String(fd.get("note") ?? ""), "owner");
  revalidatePath("/owner/ai");
  redirect(`/owner/ai?m=${ok ? "vipdone" : "bad"}`);
}

export async function saveMasterState(fd: FormData) {
  const { tenantId, db } = await guard();
  const { setMasterState } = await import("@/lib/master-state");
  const mins = Number(fd.get("minutes") || 0);
  const until = mins > 0 && mins <= 720 ? new Date(Date.now() + mins * 60000).toISOString() : null;
  await setMasterState(db, tenantId, String(fd.get("state") ?? ""), until);
  revalidatePath("/owner/today"); revalidatePath("/owner/ai");
  redirect("/owner/today?m=state");
}

export async function decidePlaybook(fd: FormData) {
  const { tenantId, db } = await guard();
  const { setApproval } = await import("@/lib/playbooks");
  await setApproval(db, tenantId, String(fd.get("id") ?? ""), fd.get("decision") === "approve");
  revalidatePath("/owner/scripts");
  redirect("/owner/scripts?m=ok");
}

export async function saveTenantProfile(fd: FormData) {
  const { tenantId, db } = await guard();
  const { saveProfile } = await import("@/lib/tenant-profile");
  const r = await saveProfile(db, tenantId, Object.fromEntries(fd.entries()));
  revalidatePath("/owner/settings"); revalidatePath("/owner/scripts");
  redirect(`/owner/settings?m=${r.ok ? "profile" : r.reason === "migration" ? "profile_migration" : "profile_bad"}`);
}

/** Срок повторного визита по услугам */
export async function saveServiceRebookAction(fd: FormData) {
  const { tenantId, db } = await guard();
  const { saveServiceRebook } = await import("@/lib/service-rebook");
  const values: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("svc_")) values[k.slice(4)] = String(v);
  let r = { saved: 0, bad: 0 };
  try { r = await saveServiceRebook(db, tenantId, values, "owner"); } catch { redirect("/owner/settings?m=migration"); }
  revalidatePath("/owner/settings");
  redirect(`/owner/settings?m=saved&n=${r.saved}&bad=${r.bad}`);
}

/** Запомнить ответ для ИИ (в черновик темы). mode: reply = ещё и отправить клиенту; many = группа вопросов без контакта */
async function lesson(fd: FormData, reply: boolean) {
  const { tenantId, db } = await guard();
  const { rememberForAi, resolveMany } = await import("@/lib/lessons");
  const ids = String(fd.get("ids") ?? fd.get("id") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const text = String(fd.get("text") ?? "");
  let res: string = await rememberForAi(db, tenantId, String(fd.get("topic")), String(fd.get("q") ?? ""), text, "owner");
  if (res === "ok") {
    if (reply && ids[0]) { const { replyToHandoff } = await import("@/lib/master-replies"); await replyToHandoff(db, tenantId, ids[0], text, "owner"); }
    else await resolveMany(db, tenantId, ids);
  }
  revalidatePath("/owner/ai");
  redirect(`/owner/ai?m=${res === "ok" ? "lesson" : res === "too_long" ? "lesson_long" : "bad"}`);
}
export async function replyAndRemember(fd: FormData) { await lesson(fd, true); }
export async function rememberOnly(fd: FormData) { await lesson(fd, false); }

/** Каталог услуг: добавить или изменить */
export async function saveServiceAction(fd: FormData) {
  const { tenantId, db } = await guard();
  const { saveService } = await import("@/lib/service-catalog");
  const g = (k: string) => String(fd.get(k) ?? "");
  const r = await saveService(db, tenantId, {
    id: g("id") || undefined,
    title: { ru: g("title_ru"), en: g("title_en"), uk: g("title_uk") },
    desc: { ru: g("desc_ru"), en: g("desc_en"), uk: g("desc_uk") },
    duration_min: Number(g("duration")), price_mode: g("price_mode") as "from", price_eur: g("price"), active: fd.get("active") === "on",
  }, "owner");
  revalidatePath("/owner/services"); revalidatePath("/");
  redirect(`/owner/services?m=${r}`);
}

export async function setInboxStatus(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id") ?? ""), status = String(fd.get("status") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id) || !["new", "read", "handled"].includes(status)) return;
  const { markInbox } = await import("@/lib/mail-center");
  await markInbox(db, tenantId, id, status as "new" | "read" | "handled");
  revalidatePath("/owner/mail");
}

export async function resetClientDataAction(fd: FormData) {
  const { tenantId, db } = await guard();
  if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "ОЧИСТИТЬ") redirect("/owner/settings?m=reset_bad#reset");
  const { resetClientData } = await import("@/lib/reset-data");
  await resetClientData(db, tenantId, "owner");
  revalidatePath("/owner", "layout");
  redirect("/owner/settings?m=reset#reset");
}

export async function addPayment(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id")), back = String(fd.get("back") ?? "");
  const euros = Number(String(fd.get("amount") ?? "").replace(",", "."));
  const kind = fd.get("kind") === "refund" ? "refund" : "paid";
  const method = (["cash", "card", "transfer", "other"] as const).find((m) => m === fd.get("method")) ?? "other";
  const { recordPayment, PaymentError } = await import("@/lib/payments");
  let m = "paysaved";
  try { await recordPayment(db, { tenantId, appointmentId: id, kind, amountCents: Math.round(euros * 100), method, note: String(fd.get("note") ?? ""), idemKey: String(fd.get("idem") ?? "") || undefined }); }
  catch (e) { m = e instanceof PaymentError ? (e.code === "exceeds_paid" ? "payexceeds" : "paybad") : "error"; }
  revalidatePath(`/owner/appointments/${id}`);
  redirect(`/owner/appointments/${id}?m=${m}${back ? `&back=${encodeURIComponent(back)}` : ""}`);
}

export async function queueTask(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id")); const { addNote } = await import("@/lib/client-model");
  await addNote(db, tenantId, id, "communication", "Задача: связаться с клиентом по повторному визиту (из списка «Кого позвать»)", "owner");
  revalidatePath("/owner/queue");
  redirect("/owner/queue?m=task");
}

export async function retryReply(fd: FormData) {
  const { tenantId, db } = await guard();
  const { deliverMasterReply } = await import("@/lib/master-replies");
  await deliverMasterReply(db, tenantId, String(fd.get("id")));
  revalidatePath("/owner/ai");
  redirect("/owner/ai");
}

export async function saveClientRebook(fd: FormData) {
  const { tenantId, db } = await guard();
  const id = String(fd.get("id")), raw = String(fd.get("days") ?? "").trim();
  const { setClientRebook } = await import("@/lib/service-rebook");
  const ok = await setClientRebook(db, tenantId, id, raw === "" ? null : Number(raw));
  revalidatePath(`/owner/clients/${id}`);
  redirect(`/owner/clients/${id}?m=${ok ? "channel" : "error"}`);
}
