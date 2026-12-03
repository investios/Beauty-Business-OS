import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { recordPayment, paymentSummary, PaymentError } from "@/lib/payments";

async function appt() {
  const c = await setup();
  const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
  const b = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[2].startUtc, client: person(), idempotencyKey: key(), consentService: true, now: NOW });
  return { c, id: b.appointmentId };
}
describe("оплата отдельно от записи (R0-12)", () => {
  it("состоявшийся визит без оплаты, затем оплата и частичный возврат; статус визита не меняется", async () => {
    const { c, id } = await appt();
    await ownerSetStatus(c.db, { tenantId: c.tenantId, id, status: "completed" });
    expect((await paymentSummary(c.db, c.tenantId, id)).state).toBe("unpaid");
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "paid", amountCents: 8000, method: "cash" });
    expect((await paymentSummary(c.db, c.tenantId, id, 8000)).state).toBe("paid");
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "refund", amountCents: 2000 });
    expect(await paymentSummary(c.db, c.tenantId, id)).toMatchObject({ paid: 8000, refunded: 2000, net: 6000, state: "partly_refunded" });
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "refund", amountCents: 6000 });
    expect((await paymentSummary(c.db, c.tenantId, id)).state).toBe("refunded");
    expect((await c.db.all<{ status: string }>("SELECT status FROM appointments WHERE id=?1", [id]))[0].status).toBe("completed");
  });
  it("возврат больше оплаченного, нулевая и дробная сумма отклоняются", async () => {
    const { c, id } = await appt();
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "paid", amountCents: 1000 });
    for (const [kind, amountCents] of [["refund", 1001], ["paid", 0], ["paid", 10.5], ["paid", -5]] as const) await expect(recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind, amountCents })).rejects.toBeInstanceOf(PaymentError);
  });
  it("повтор с тем же ключом не дублирует; чужой салон не может записать платёж", async () => {
    const { c, id } = await appt();
    await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "paid", amountCents: 500, idemKey: "k-1" });
    expect((await recordPayment(c.db, { tenantId: c.tenantId, appointmentId: id, kind: "paid", amountCents: 500, idemKey: "k-1" })).duplicate).toBe(true);
    expect((await paymentSummary(c.db, c.tenantId, id)).paid).toBe(500);
    await expect(recordPayment(c.db, { tenantId: c.tenantB, appointmentId: id, kind: "paid", amountCents: 500 })).rejects.toMatchObject({ code: "not_found" });
  });
});
