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
