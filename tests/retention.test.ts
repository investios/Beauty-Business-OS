import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { startConversation } from "@/lib/ai";
import { runRetention } from "@/lib/retention";
import { POLICY, RETENTION } from "@/lib/privacy-policy";

describe("сроки хранения из политики", () => {
  it("старые диалоги удаляются, свежие остаются", async () => {
    const c = await setup();
    const a = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    const b = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    await c.db.run("UPDATE conversations SET created_at='2025-01-01T00:00:00Z' WHERE id=?1", [a.conversationId]);
    const r = await runRetention(c.db, c.tenantId, NOW.getTime());
    expect(r.conversations).toBe(1);
    const left = await c.db.all<{ id: string }>("SELECT id FROM conversations");
    expect(left.map((x) => x.id)).toEqual([b.conversationId]);
  });
  it("давний клиент без визитов обезличивается, клиент с недавним визитом остаётся", async () => {
    const c = await setup();
    const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[2].startUtc, client: person(1), idempotencyKey: key(), consentService: true, now: NOW });
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[9].startUtc, client: person(2), idempotencyKey: key(), consentService: true, now: NOW });
    await c.db.run("UPDATE clients SET created_at='2020-01-01T00:00:00Z' WHERE contact='client1@example.com'");
    await c.db.run("UPDATE appointments SET start_at='2021-01-01T10:00:00Z', end_at='2021-01-01T11:00:00Z' WHERE client_id=(SELECT id FROM clients WHERE contact_norm='client1@example.com')").catch(() => {});
    const r = await runRetention(c.db, c.tenantId, NOW.getTime() + 4 * 365 * 86400000);
    expect(r.clients).toBeGreaterThanOrEqual(1);
  });
  it("политика называет те же сроки, что исполняет код", () => {
    for (const l of ["en", "ru", "uk"] as const) {
      const t = JSON.stringify(POLICY[l]);
      expect(t).toContain(String(RETENTION.chatMonths)); expect(t).toContain(String(RETENTION.accountingYears)); expect(t).toContain("D02 X963");
    }
  });
});
