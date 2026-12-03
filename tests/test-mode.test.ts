import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { planLifecycle, runLifecycle } from "@/lib/lifecycle";
import { setTestMode, getPolicies } from "@/lib/policies";
import { parseRating, captureReviewReply } from "@/lib/review-reply";
import { handleEvent } from "@/lib/resend-webhook";
import { planReminders } from "@/lib/reminders";
import { DEFAULT_POLICIES } from "@/lib/policies";

type Ctx = Awaited<ReturnType<typeof setup>>;
const ms = (iso: string) => new Date(iso).getTime();
async function visit(c: Ctx, marketing = true) {
  const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
  const r = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { ...person(1), locale: "ru" }, idempotencyKey: key(), consentService: true, consentMarketing: marketing, now: NOW });
  await ownerSetStatus(c.db, { tenantId: c.tenantId, id: r.appointmentId, status: "completed" });
  return { id: r.appointmentId, end: s.endUtc };
}
const sched = (c: Ctx) => c.db.all<{ kind: string; scheduled_for: string; status: string }>("SELECT kind,scheduled_for,status FROM notifications WHERE kind IN ('followup','rebook','review_request','referral_invite') ORDER BY scheduled_for");

describe("ускоренный тестовый режим", () => {
  it("выключен по умолчанию: обычные сроки (сутки, двое, трое суток и 28 дней)", async () => {
    const c = await setup(); const v = await visit(c);
    await planLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 2 * 86400000 });
    expect((await sched(c)).map((x) => x.kind).sort()).toEqual(["followup", "rebook", "referral_invite", "review_request"]);
    const rows = await sched(c); const at = (k: string) => (ms(rows.find((x) => x.kind === k)!.scheduled_for) - ms(v.end)) / 3600000;
    expect(at("review_request")).toBeGreaterThanOrEqual(47);
  });
  it("включён: 15 мин, 30 мин, 2 ч, 3 ч после визита; тихие часы не двигают сроки", async () => {
    const c = await setup(); const v = await visit(c);
    expect((await setTestMode(c.db, c.tenantId, true, "owner")).ok).toBe(true);
    await planLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 10 * 3600000 });
    const j = await sched(c);
    expect(j.map((x) => x.kind)).toEqual(["followup", "review_request", "rebook", "referral_invite"]);
    expect(j.map((x) => (ms(x.scheduled_for) - ms(v.end)) / 60000)).toEqual([15, 30, 120, 180]);
  });
  it("выключение возвращает обычные сроки и снимает тестовые письма", async () => {
    const c = await setup(); const v = await visit(c);
    await setTestMode(c.db, c.tenantId, true, "owner");
    await planLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 3600000 });
    const off = await setTestMode(c.db, c.tenantId, false, "owner");
    expect(off.requeued).toBe(4);
    await planLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 3600000 });
    const live = (await sched(c)).filter((x) => x.status === "queued");
    expect(live.map((x) => x.kind).sort()).toEqual(["followup", "rebook", "referral_invite", "review_request"]);
    expect(ms(live.find((x) => x.kind === "rebook")!.scheduled_for)).toBeGreaterThanOrEqual(ms(v.end) + 28 * 86400000);
    expect((await getPolicies(c.db, c.tenantId)).values.test_mode).toBe(0);
  });
  it("в тестовом режиме просьба об отзыве формируется, а письмо с личной ссылкой несёт код приглашения", async () => {
    const c = await setup(); const v = await visit(c);
    await setTestMode(c.db, c.tenantId, true, "owner");
    const r = await runLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 4 * 3600000 });
    expect(r.simulated).toBeGreaterThanOrEqual(4);
    const m = await c.db.all<{ kind: string; body: string }>("SELECT n.kind,m.body FROM lifecycle_messages m JOIN notifications n ON n.id=m.notification_id WHERE n.kind IN ('review_request','referral_invite')");
    expect(m.map((x) => x.kind).sort()).toEqual(["referral_invite", "review_request"]);
    expect(await c.db.all("SELECT 1 FROM referral_codes")).toHaveLength(1);
  });
  it("письмо с ссылкой для друзей не уходит без маркетингового согласия", async () => {
    const c = await setup(); const v = await visit(c, false);
    await setTestMode(c.db, c.tenantId, true, "owner");
    await runLifecycle(c.db, c.tenantId, { nowMs: ms(v.end) + 4 * 3600000 });
    const sk = await c.db.all<{ kind: string; skip_reason: string | null }>("SELECT n.kind,m.skip_reason FROM lifecycle_messages m JOIN notifications n ON n.id=m.notification_id WHERE m.mode='skipped'");
    expect(sk.map((x) => x.kind).filter((k) => k !== "booking_confirmation").sort()).toEqual(["rebook", "referral_invite"]);
  });
  it("напоминание за час ставится само", () => {
    const start = new Date("2026-12-01T10:00:00Z"), now = new Date("2026-12-01T07:00:00Z");
    expect(planReminders(start, now, { ...DEFAULT_POLICIES, remind_one_hour: 0, test_mode: 0 }).map((r) => r.kind)).not.toContain("reminder_1h");
    expect(planReminders(start, now, { ...DEFAULT_POLICIES, remind_one_hour: 0, test_mode: 1 }).map((r) => r.kind)).toContain("reminder_1h");
  });
});

describe("подтверждение записи письмом", () => {
  it("подтверждение, лежавшее «не настроено», обрабатывается на ближайшем запуске ровно один раз", async () => {
    const c = await setup();
    const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { ...person(2), locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
    const a = await runLifecycle(c.db, c.tenantId, { nowMs: NOW.getTime() - 120000 });
    const b = await runLifecycle(c.db, c.tenantId, { nowMs: NOW.getTime() - 60000 });
    expect(a.simulated).toBeGreaterThanOrEqual(1);
    expect(b.simulated).toBe(0);
    expect(await c.db.all("SELECT 1 FROM lifecycle_messages m JOIN notifications n ON n.id=m.notification_id WHERE n.kind='booking_confirmation'")).toHaveLength(1);
  });
});

describe("ответ на просьбу об отзыве", () => {
  it("разбор оценки", () => {
    expect(parseRating("5")).toEqual({ rating: 5, body: "" });
    expect(parseRating("4 - всё понравилось, спасибо\n\nOn Mon, X wrote:\n> 1")).toEqual({ rating: 4, body: "всё понравилось, спасибо" });
    expect(parseRating("Оценка: 3. Долго ждала")).toEqual({ rating: 3, body: "Долго ждала" });
    expect(parseRating("5/5 супер")?.rating).toBe(5);
    expect(parseRating("Спасибо, было здорово")).toBeNull();
    expect(parseRating("10 из 10")).toBeNull();
    expect(parseRating("> 5 старая цитата")).toBeNull();
  });
  it("ответ клиента становится отзывом на его визите, повторный ответ второй отзыв не создаёт", async () => {
    const c = await setup(); const v = await visit(c);
    const cl = await c.db.all<{ contact: string }>("SELECT contact FROM clients");
    const nid = "n-review-1";
    await c.db.run("INSERT INTO notifications(id,tenant_id,appointment_id,kind,status,scheduled_for,created_at) VALUES (?1,?2,?3,'review_request','sent',?4,?4)", [nid, c.tenantId, v.id, new Date().toISOString()]);
    expect(await captureReviewReply(c.db, c.tenantId, `Клиент <${cl[0].contact.toUpperCase()}>`, "5 — спасибо!")).toBe("review_saved");
    expect(await captureReviewReply(c.db, c.tenantId, cl[0].contact, "4")).toBe("no_match");
    const r = await c.db.all<{ rating: number; body: string; source: string; appointment_id: string }>("SELECT rating,body,source,appointment_id FROM reviews");
    expect(r).toEqual([{ rating: 5, body: "спасибо!", source: "email", appointment_id: v.id }]);
  });
  it("письмо от незнакомого адреса отзывом не становится", async () => {
    const c = await setup(); await visit(c);
    expect(await captureReviewReply(c.db, c.tenantId, "stranger@example.com", "5")).toBe("no_match");
  });
  it("через вебхук входящего письма", async () => {
    const c = await setup(); const v = await visit(c);
    const cl = await c.db.all<{ contact: string }>("SELECT contact FROM clients");
    await c.db.run("INSERT INTO tenant_outbound(tenant_id,inbound_address,updated_at) VALUES (?1,'inbox@mail.test',?2) ON CONFLICT(tenant_id) DO UPDATE SET inbound_address='inbox@mail.test'", [c.tenantId, new Date().toISOString()]);
    await c.db.run("INSERT INTO notifications(id,tenant_id,appointment_id,kind,status,scheduled_for,created_at) VALUES ('n2',?1,?2,'review_request','sent',?3,?3)", [c.tenantId, v.id, new Date().toISOString()]);
    const out = await handleEvent(c.db, "evt-1", { type: "email.received", data: { email_id: "em1", from: cl[0].contact, to: ["inbox@mail.test"], subject: "Re: отзыв" } }, async () => "3 долго ждала");
    expect(out).toBe("inbound_saved");
    expect((await c.db.all<{ rating: number }>("SELECT rating FROM reviews"))[0].rating).toBe(3);
  });
});
