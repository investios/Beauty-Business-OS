import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { buildBrief, briefText, deliverBrief } from "@/lib/brief";
import { setOwnerEmail } from "@/lib/owner-alerts";
import { setMasterState } from "@/lib/master-state";
import { setOwnerChannels } from "@/lib/telegram";

describe("вечерняя сводка (R0-30)", () => {
  it("содержит длительность и свободные окна; наружу уходит без фамилий, заметок и контактов; один раз в день; в «не беспокоить» откладывается", async () => {
    const c = await setup();
    const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 3 });
    const tomorrow = s.find((x) => x.startUtc.slice(0, 10) > NOW.toISOString().slice(0, 10))!;
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: tomorrow.startUtc, client: { name: "Анна Секретова", contact: "secret@example.com", locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
    const cl = (await c.db.all<{ id: string }>("SELECT id FROM clients"))[0].id;
    await c.db.run("INSERT INTO client_notes(id,tenant_id,client_id,category,body,author,created_at) VALUES ('n1',?1,?2,'health','аллергия на клей',?3,?4)", [c.tenantId, cl, "owner", NOW.toISOString()]);
    const b = await buildBrief(c.db, c.tenantId, NOW.getTime());
    expect(b.visits).toHaveLength(1); expect(b.visits[0].durationMin).toBeGreaterThan(0); expect(b.visits[0].notes.join()).toContain("аллергия");
    const t = briefText(b); const all = t.subject + t.body;
    expect(all).toContain("Анна"); expect(all).not.toContain("Секретова"); expect(all).not.toContain("secret@example.com"); expect(all).not.toContain("аллергия"); expect(all).toMatch(/\/owner\/today/);
    expect(await deliverBrief(c.db, c.tenantId, b, NOW.getTime())).toMatchObject({ skipped: "no_channel" });
    await setOwnerEmail(c.db, c.tenantId, "me@example.com"); await setOwnerChannels(c.db, c.tenantId, true, false);
    await setMasterState(c.db, c.tenantId, "dnd", null);
    expect((await deliverBrief(c.db, c.tenantId, b, NOW.getTime())).skipped).toBe("dnd");
    await setMasterState(c.db, c.tenantId, "available", null);
    expect(await deliverBrief(c.db, c.tenantId, b, NOW.getTime())).toMatchObject({ simulated: 1, skipped: null });
    expect((await deliverBrief(c.db, c.tenantId, b, NOW.getTime())).skipped).toBe("already_sent");
  });
});
