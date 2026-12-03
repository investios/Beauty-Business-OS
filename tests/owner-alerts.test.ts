import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { collectAlerts, runOwnerAlerts, setOwnerEmail, getOwnerEmail } from "@/lib/owner-alerts";

type Ctx = Awaited<ReturnType<typeof setup>>;
async function book(c: Ctx, i = 1) {
  const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[i - 1];
  const r = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { ...person(i), locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
  return { id: r.appointmentId, end: new Date(s.endUtc).getTime() };
}

describe("уведомления мастеру", () => {
  it("без адреса ничего не отправляется", async () => {
    const c = await setup(); await book(c);
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).skipped).toBe(true);
  });
  it("R0-08: недоставленное письмо клиенту попадает в уведомления мастеру один раз", async () => {
    const c = await setup(); const { id } = await book(c);
    await c.db.run("INSERT INTO notifications(id,tenant_id,appointment_id,kind,channel,status,scheduled_for,error,created_at) VALUES ('nf1',?1,?2,'reminder_24h','email','failed',?3,'resend_422',?3)", [c.tenantId, id, NOW.toISOString()]);
    const al = (await collectAlerts(c.db, c.tenantId, NOW.getTime())).filter((x) => x.kind === "delivery_failed");
    expect(al).toHaveLength(1); expect(al[0].body).toMatch(/resend_422/);
  });
  it("адрес проверяется и сохраняется", async () => {
    const c = await setup();
    expect(await setOwnerEmail(c.db, c.tenantId, "не адрес")).toBe(false);
    expect(await setOwnerEmail(c.db, c.tenantId, " Me@Example.com ")).toBe(true);
    expect(await getOwnerEmail(c.db, c.tenantId)).toBe("me@example.com");
  });
  it("новая запись: одно уведомление, повторный запуск ничего не добавляет", async () => {
    const c = await setup(); await setOwnerEmail(c.db, c.tenantId, "me@example.com"); await book(c);
    const a = await runOwnerAlerts(c.db, c.tenantId, NOW.getTime());
    expect(a.simulated + a.sent).toBe(1);
    const b = await runOwnerAlerts(c.db, c.tenantId, NOW.getTime() + 60000);
    expect(b.simulated + b.sent).toBe(0);
  });
  it("после окончания визита приходит просьба отметить его, один раз", async () => {
    const c = await setup(); const a = await book(c);
    const al = await collectAlerts(c.db, c.tenantId, a.end + 60000);
    expect(al.map((x) => x.kind).sort()).toEqual(["appt_done", "appt_new"]);
    expect(al.find((x) => x.kind === "appt_done")!.body).toContain(`/owner/appointments/${a.id}`);
  });
  it("отмеченный состоявшимся визит напоминания не вызывает", async () => {
    const c = await setup(); const a = await book(c);
    await c.db.run("UPDATE appointments SET status='completed' WHERE id=?1", [a.id]);
    expect((await collectAlerts(c.db, c.tenantId, a.end + 60000)).map((x) => x.kind)).toEqual(["appt_new"]);
  });
  it("ответ клиента и отзыв по письму попадают в уведомления", async () => {
    const c = await setup(); const a = await book(c);
    const cl = await c.db.all<{ id: string }>("SELECT id FROM clients");
    await c.db.run("INSERT INTO inbound_emails(id,tenant_id,provider_email_id,from_addr,to_addr,subject,body_text,received_at) VALUES ('i1',?1,'p1','x@y.z','inbox@m','Re: отзыв','5 супер',?2)", [c.tenantId, new Date(NOW.getTime()).toISOString()]);
    await c.db.run("INSERT INTO reviews(id,tenant_id,client_id,appointment_id,rating,body,source,created_at) VALUES ('r1',?1,?2,?3,5,'супер','email',?4)", [c.tenantId, cl[0].id, a.id, new Date(NOW.getTime()).toISOString()]);
    const kinds = (await collectAlerts(c.db, c.tenantId, NOW.getTime() + 1000)).map((x) => x.kind);
    expect(kinds).toContain("inbound"); expect(kinds).toContain("review");
  });
});

import { setMasterState } from "@/lib/master-state";
describe("состояния мастера и уведомления (R0-29)", () => {
  it("на процедуре и «не беспокоить» уведомления копятся, после снятия уходят один раз", async () => {
    const c = await setup(); await setOwnerEmail(c.db, c.tenantId, "me@example.com"); await book(c);
    await setMasterState(c.db, c.tenantId, "in_procedure", null);
    const held = await runOwnerAlerts(c.db, c.tenantId, NOW.getTime());
    expect(held.sent + held.simulated).toBe(0);
    await setMasterState(c.db, c.tenantId, "dnd", null);
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).simulated).toBe(0);
    await setMasterState(c.db, c.tenantId, "available", null);
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).simulated).toBe(1);
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).simulated).toBe(0);
  });
  it("перерыв: накопленное уходит одним пакетом, каждое событие отмечено, повтора нет", async () => {
    const c = await setup(); await setOwnerEmail(c.db, c.tenantId, "me@example.com");
    for (let i = 1; i <= 5; i++) await book(c, i);
    await setMasterState(c.db, c.tenantId, "break", null);
    const r = await runOwnerAlerts(c.db, c.tenantId, NOW.getTime());
    expect(r.simulated + r.sent).toBe(1);
    expect((await c.db.all("SELECT 1 FROM owner_alert_log WHERE tenant_id=?1", [c.tenantId])).length).toBe(5);
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).simulated).toBe(0);
  });
});
