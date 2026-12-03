import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { clientQueue } from "@/lib/client-queue";
import { suppress } from "@/lib/suppression";
import { addComplaint } from "@/lib/client-model";

describe("список «кого позвать» (R0-16)", () => {
  it("показывает давних клиентов, объясняет блокировки, фильтрует, ничего не отправляет и не видит чужой салон", async () => {
    const c = await setup();
    const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) { const b = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[i * 3].startUtc, client: person(i), idempotencyKey: key(), consentService: true, consentMarketing: i !== 3, now: NOW }); ids.push(b.appointmentId); await ownerSetStatus(c.db, { tenantId: c.tenantId, id: b.appointmentId, status: "completed" }); }
    const later = NOW.getTime() + 200 * 86400000;
    await suppress(c.db, c.tenantId, "client2@example.com", "unsubscribe");
    const cl1 = (await c.db.all<{ id: string }>("SELECT id FROM clients WHERE contact='client1@example.com'"))[0].id;
    await addComplaint(c.db, c.tenantId, cl1, "не понравилось", "owner");
    const all = await clientQueue(c.db, c.tenantId, {}, later);
    expect(all).toHaveLength(3);
    const by = Object.fromEntries(all.map((x) => [x.contact, x]));
    expect(by["client1@example.com"].blockers).toContain("открыта жалоба");
    expect(by["client2@example.com"].blockers).toContain("в списке «не писать»");
    expect(by["client3@example.com"].blockers).toContain("нет согласия на рассылки");
    expect(all.every((x) => x.due && x.draft.body.length > 10)).toBe(true);
    expect((await clientQueue(c.db, c.tenantId, { consent: "yes", complaint: "no" }, later)).map((x) => x.contact)).toEqual(["client2@example.com"]);
    expect(await clientQueue(c.db, c.tenantId, { minDaysSinceVisit: 400 }, later)).toHaveLength(0);
    expect(await c.db.all("SELECT 1 FROM notifications WHERE kind='rebook' AND status IN ('sent','delivered')")).toHaveLength(0);
    expect(await clientQueue(c.db, c.tenantB, {}, later)).toHaveLength(0);
  });
});

import { setClientRebook } from "@/lib/service-rebook";
import { planLifecycle } from "@/lib/lifecycle";
describe("индивидуальный срок повторного визита (R0-26)", () => {
  it("override клиента перекрывает общий срок и в списке, и в планировании; границы проверяются", async () => {
    const c = await setup();
    const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
    const b = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[3].startUtc, client: person(1), idempotencyKey: key(), consentService: true, now: NOW });
    await ownerSetStatus(c.db, { tenantId: c.tenantId, id: b.appointmentId, status: "completed" });
    const cid = (await c.db.all<{ id: string }>("SELECT id FROM clients"))[0].id;
    const later = new Date(s[3].endUtc).getTime() + 40 * 86400000;
    const def = (await clientQueue(c.db, c.tenantId, {}, later))[0].dueDays;
    expect(await setClientRebook(c.db, c.tenantId, cid, 6)).toBe(false); expect(await setClientRebook(c.db, c.tenantId, cid, 400)).toBe(false); expect(await setClientRebook(c.db, c.tenantB, cid, 30)).toBe(false);
    expect(await setClientRebook(c.db, c.tenantId, cid, 30)).toBe(true);
    const q = (await clientQueue(c.db, c.tenantId, {}, later))[0]; expect(q.dueDays).toBe(30); expect(q.due).toBe(true); expect(def).not.toBe(30);
    await planLifecycle(c.db, c.tenantId, { nowMs: later, send: false });
    const rb = (await c.db.all<{ scheduled_for: string }>("SELECT scheduled_for FROM notifications WHERE kind='rebook' AND status='queued'"))[0];
    expect(new Date(rb.scheduled_for).getTime() - new Date(s[3].endUtc).getTime()).toBeLessThan(31 * 86400000);
    await setClientRebook(c.db, c.tenantId, cid, null); expect((await clientQueue(c.db, c.tenantId, {}, later))[0].dueDays).toBe(def);
  });
});
