import { describe, it, expect } from "vitest";
import { setup, person, key, NOW } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { suppress } from "@/lib/suppression";
import { funnel, journey, journeyCsv, fullDump, unsubscribes } from "@/lib/funnel";

describe("панель платформы: маркетинг и путь клиента", () => {
  it("воронка, хронология, отписки и полная выгрузка без секретов", async () => {
    const c = await setup();
    const sl = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
    const r = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: sl.startUtc, client: person(1), idempotencyKey: key(), consentService: true, consentMarketing: true, now: NOW });
    await ownerSetStatus(c.db, { tenantId: c.tenantId, id: r.appointmentId, status: "completed" });
    await suppress(c.db, c.tenantId, person(1).contact, "unsubscribe");
    const f = await funnel(c.db, c.tenantId, 3650);
    expect(f.find((x) => x.key === "booked")!.count).toBe(1);
    expect(f.find((x) => x.key === "completed")!.count).toBe(1);
    expect(f.map((x) => x.key)).toEqual(["conv", "client", "booked", "completed", "followup", "review", "referral", "rebook"]);
    const ev = await journey(c.db, c.tenantId, 3650);
    expect(ev.some((e) => e.event.startsWith("не писать"))).toBe(true);
    expect((await unsubscribes(c.db, c.tenantId, 3650)).length).toBe(1);
    expect(journeyCsv(ev).startsWith("﻿at,client")).toBe(true);
    const dump = await fullDump(c.db, c.tenantId);
    expect(JSON.stringify(dump)).not.toMatch(/manage_token/);
    expect(dump.suppressions.length).toBe(1);
  });
  it("выгрузка не смешивает салоны", async () => {
    const c = await setup();
    await suppress(c.db, c.tenantB, "x@y.com", "unsubscribe");
    expect((await fullDump(c.db, c.tenantId)).suppressions.length).toBe(0);
  });
});
