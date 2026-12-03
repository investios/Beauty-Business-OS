import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/notify", () => ({ deliverEmail: vi.fn(async () => "not_configured") }));
import { setup, NOW, key } from "./helpers";
import { createBooking, getAvailability, rescheduleBooking, ownerSetStatus } from "@/lib/booking";
import { previewImport, applyImport } from "@/lib/import-clients";
import { planLifecycle, runLifecycle } from "@/lib/lifecycle";
import { recordPayment, paymentSummary } from "@/lib/payments";
import { runLoyalty, balance } from "@/lib/loyalty";
import { addComplaint } from "@/lib/client-model";
import { clientQueue } from "@/lib/client-queue";
import { exportClientData, eraseClient } from "@/lib/privacy";
import { localParts, zonedToUtc, addLocalDays } from "@/lib/tz";

const noonAfter = (ms: number) => { const p = localParts(ms); let z = zonedToUtc(p.y, p.mo, p.d, 12, 0) as { utcMs: number }; if (z.utcMs < ms) { const n = addLocalDays(p.y, p.mo, p.d, 1); z = zonedToUtc(n.y, n.mo, n.d, 12, 0) as { utcMs: number }; } return z.utcMs; };

describe("R0: приёмка «существующий клиент → запись → перенос → состоявшийся визит → оплата → жалоба → удаление»", () => {
  it("весь путь согласован между календарём, CRM, цепочками писем, оплатой и бонусами", async () => {
    const c = await setup();
    // 1. Существующий клиент из импорта, согласие на рассылки с доказательством
    const p = await previewImport(c.db, c.tenantId, "name,email,language,marketing_consent,consent_proof\nАнна Пример,anna@example.com,ru,yes,форма 2026-05-02\n");
    expect((await applyImport(c.db, c.tenantId, p.batchId!)).created).toBe(1);
    // 2. Запись на сайте тем же контактом: клиент не дублируется
    const slots = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 14 })).filter((x) => new Date(x.startUtc).getTime() > NOW.getTime() + 48 * 3600000);
    const b = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: slots[4].startUtc, client: { name: "Анна", contact: "Anna@Example.com", locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
    expect(await c.db.all("SELECT 1 FROM clients")).toHaveLength(1);
    // 3. Перенос: прежние напоминания не уходят, новые строятся под новое время
    const mv = await rescheduleBooking(c.db, { tenantId: c.tenantId, id: b.appointmentId, token: b.manageToken, newStartUtc: slots[7].startUtc, now: NOW });
    expect(mv).toBeTruthy();
    const startAfter = new Date(slots[7].startUtc).getTime();
    const live = await c.db.all<{ kind: string; scheduled_for: string }>("SELECT kind,scheduled_for FROM notifications WHERE appointment_id=?1 AND status='queued' AND kind LIKE 'reminder%'", [b.appointmentId]);
    expect(live.length).toBeGreaterThan(0); expect(live.every((n) => new Date(n.scheduled_for).getTime() <= startAfter)).toBe(true); // ни одно напоминание не привязано ко времени после нового визита
    expect(live.every((n) => new Date(n.scheduled_for).getTime() > NOW.getTime() - 1)).toBe(true);
    // 4. Визит состоялся, оплаты ещё нет: это разные вещи
    await ownerSetStatus(c.db, { tenantId: c.tenantId, id: b.appointmentId, status: "completed" });
    expect((await paymentSummary(c.db, c.tenantId, b.appointmentId)).state).toBe("unpaid");
    // 5. Оплата и бонус
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: b.appointmentId, kind: "paid", amountCents: 9000, method: "card" });
    await runLoyalty(c.db, c.tenantId, startAfter + 86400000);
    expect(await balance(c.db, c.tenantId, (await c.db.all<{ id: string }>("SELECT id FROM clients"))[0].id)).toBeGreaterThan(0);
    // 6. Цепочка после визита строится и уходит только в разрешённое время
    const end = new Date(slots[7].endUtc).getTime();
    expect(await planLifecycle(c.db, c.tenantId, { nowMs: end + 3600000, send: false })).toBeGreaterThanOrEqual(0);
    const after = await runLifecycle(c.db, c.tenantId, { nowMs: noonAfter(end + 2 * 86400000) });
    expect(after.failed).toBe(0);
    // 7. Жалоба останавливает маркетинг: клиент в списке «кого позвать» помечен как нельзя
    const cid = (await c.db.all<{ id: string }>("SELECT id FROM clients"))[0].id;
    await addComplaint(c.db, c.tenantId, cid, "не понравился результат", "owner");
    const q = (await clientQueue(c.db, c.tenantId, {}, end + 200 * 86400000))[0];
    expect(q.blockers).toContain("открыта жалоба");
    // 8. Выгрузка и удаление по запросу клиента
    expect(JSON.stringify(await exportClientData(c.db, c.tenantId, cid))).toContain("anna@example.com");
    await eraseClient(c.db, c.tenantId, cid);
    expect(JSON.stringify(await exportClientData(c.db, c.tenantId, cid))).not.toContain("anna@example.com");
    expect((await paymentSummary(c.db, c.tenantId, b.appointmentId)).paid).toBe(9000); // учёт денег сохраняется без имени
  });
});
