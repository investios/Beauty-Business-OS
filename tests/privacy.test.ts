import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { exportClientData, eraseClient } from "@/lib/privacy";
import { handleMessage, startConversation } from "@/lib/ai";

async function seed() {
  const c = await setup();
  const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
  const b = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[2].startUtc, client: person(1), idempotencyKey: key(), consentService: true, now: NOW });
  const o = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[9].startUtc, client: person(2), idempotencyKey: key(), consentService: true, now: NOW });
  const cl = (await c.db.all<{ id: string; contact: string }>("SELECT id,contact FROM clients ORDER BY created_at, contact")).find((x) => x.contact === "client1@example.com")!;
  const other = (await c.db.all<{ id: string; contact: string }>("SELECT id,contact FROM clients")).find((x) => x.contact === "client2@example.com")!;
  const conv = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
  await handleMessage(c.db, { tenantId: c.tenantId, conversationId: conv.conversationId, text: "Здравствуйте, меня зовут Анна", localeHint: "ru", now: NOW, llm: async () => null });
  await c.db.run("UPDATE conversations SET client_id=?2 WHERE id=?1", [conv.conversationId, cl.id]);
  await c.db.run("INSERT INTO client_notes(id,tenant_id,client_id,category,body,author,created_at) VALUES ('n1',?1,?2,'health','аллергия на X',?3,?4)", [c.tenantId, cl.id, "owner", NOW.toISOString()]);
  return { c, cl, other, b, o, conv };
}

describe("выдача и удаление данных клиента (R0-09)", () => {
  it("выгрузка содержит данные клиента и не содержит чужих", async () => {
    const { c, cl } = await seed();
    const d = (await exportClientData(c.db, c.tenantId, cl.id))!;
    const txt = JSON.stringify(d);
    expect(txt).toContain("client1@example.com"); expect(txt).toContain("аллергия на X"); expect(txt).toContain("Анна");
    expect(txt).not.toContain("client2@example.com");
    expect((d.appointments as unknown[]).length).toBe(1);
  });
  it("чужой салон ничего не получает и не может удалить", async () => {
    const { c, cl } = await seed();
    expect(await exportClientData(c.db, c.tenantB, cl.id)).toBeNull();
    expect((await eraseClient(c.db, c.tenantB, cl.id)).ok).toBe(false);
    expect((await c.db.all("SELECT 1 FROM clients WHERE id=?1 AND name<>'Удалённый клиент'", [cl.id])).length).toBe(1);
  });
  it("удаление обезличивает клиента, стирает диалоги и заметки, не трогает других и ставит стоп-лист", async () => {
    const { c, cl, other, conv } = await seed();
    expect((await eraseClient(c.db, c.tenantId, cl.id)).ok).toBe(true);
    const row = (await c.db.all<{ name: string; contact: string }>("SELECT name,contact FROM clients WHERE id=?1", [cl.id]))[0];
    expect(row.name).toBe("Удалённый клиент"); expect(row.contact).toMatch(/^erased:/);
    expect(await c.db.all("SELECT 1 FROM client_notes WHERE client_id=?1", [cl.id])).toHaveLength(0);
    expect(await c.db.all("SELECT 1 FROM messages WHERE conversation_id=?1", [conv.conversationId])).toHaveLength(0);
    expect(await c.db.all("SELECT 1 FROM suppressions WHERE contact_norm='client1@example.com'")).toHaveLength(1);
    expect((await c.db.all<{ contact: string }>("SELECT contact FROM clients WHERE id=?1", [other.id]))[0].contact).toBe("client2@example.com");
    expect(await c.db.all("SELECT 1 FROM audit_events WHERE action='privacy.erase'")).toHaveLength(1);
    expect(JSON.stringify(await exportClientData(c.db, c.tenantId, cl.id))).not.toContain("client1@example.com");
  });
});

import { contactVerification } from "@/lib/privacy";
describe("статус контакта (R0-15)", () => {
  it("введённый в форме контакт не подтверждён; ответ письмом подтверждает", async () => {
    const { c, cl } = await seed();
    expect(await contactVerification(c.db, c.tenantId, cl.id)).toBe("unverified");
    await c.db.run("INSERT INTO inbound_emails(id,tenant_id,provider_email_id,from_addr,to_addr,status,received_at) VALUES ('i1',?1,'p1','client1@example.com','x@y.z','new',?2)", [c.tenantId, NOW.toISOString()]);
    expect(await contactVerification(c.db, c.tenantId, cl.id)).toBe("verified");
  });
});
