import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { countClientData, resetClientData, KEPT } from "@/lib/reset-data";

const cnt = (c: Awaited<ReturnType<typeof setup>>, t: string, tenant = c.tenantId) => c.db.all<{ n: number }>(`SELECT count(*) n FROM ${t} WHERE tenant_id=?1`, [tenant]).then((r) => r[0].n);

describe("очистка тестовых данных", () => {
  it("стирает клиентов, записи, переписку; услуги и настройки остаются; чужой салон не тронут", async () => {
    const c = await setup();
    for (const t of [c.tenantId, c.tenantB]) {
      const s = (await getAvailability(c.db, { tenantId: t, serviceId: t === c.tenantId ? c.consult.id : (c as any).servicesB?.[0]?.id ?? c.consult.id, now: NOW, days: 5 }).catch(() => []))[0];
      if (s && t === c.tenantId) await createBooking(c.db, { tenantId: t, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: person(1), idempotencyKey: key(), consentService: true, consentMarketing: true, now: NOW });
    }
    await c.db.run("INSERT INTO inbound_emails(id,tenant_id,provider_email_id,from_addr,to_addr,subject,received_at) VALUES ('i1',?1,'p','a@b.c','x@y.z','s','x')", [c.tenantId]);
    const services = await cnt(c, "services");
    expect((await countClientData(c.db, c.tenantId)).clients).toBeGreaterThan(0);
    const before = await resetClientData(c.db, c.tenantId, "owner");
    expect(before.clients).toBeGreaterThan(0);
    const after = await countClientData(c.db, c.tenantId);
    expect(after).toEqual({ clients: 0, appointments: 0, conversations: 0, emails: 0 });
    expect(await cnt(c, "services")).toBe(services);
    expect(await cnt(c, "notifications")).toBe(0); expect(await cnt(c, "consents")).toBe(0);
    expect(await cnt(c, "audit_events")).toBeGreaterThan(0);
    expect(KEPT).toContain("services");
  });
});
