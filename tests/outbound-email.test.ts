import { describe, it, expect, vi, afterEach } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { runLifecycle } from "@/lib/lifecycle";
import { handleEvent, verifySignature } from "@/lib/resend-webhook";
import { isSuppressed } from "@/lib/suppression";
import { localParts, zonedToUtc, addLocalDays } from "@/lib/tz";

type Ctx = Awaited<ReturnType<typeof setup>>;
const noonAfter = (ms: number) => { const p = localParts(ms); let z = zonedToUtc(p.y, p.mo, p.d, 12, 0) as { utcMs: number }; if (z.utcMs < ms) { const n = addLocalDays(p.y, p.mo, p.d, 1); z = zonedToUtc(n.y, n.mo, n.d, 12, 0) as { utcMs: number }; } return z.utcMs; };
async function visit(c: Ctx) {
  const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
  const r = await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { ...person(1), locale: "ru" }, idempotencyKey: key(), consentService: true, consentMarketing: false, now: NOW });
  await ownerSetStatus(c.db, { tenantId: c.tenantId, id: r.appointmentId, status: "completed" });
  return { end: s.endUtc };
}
const open = async (c: Ctx, over: Record<string, string | undefined> = {}) => {
  const env: Record<string, string | undefined> = { OUTBOUND_LIVE_ENABLED: "true", RESEND_API_KEY: "re_test", OUTBOUND_TEST_ALLOWLIST: "client1@example.com", ...over };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await c.db.run("INSERT OR REPLACE INTO tenant_outbound(tenant_id,email_live,from_address,updated_at) VALUES (?1,?2,'hello@mail.investios.dev','x')", [c.tenantId, over.__live === "0" ? 0 : 1]);
};
const run = async (c: Ctx) => { const v = await visit(c); return runLifecycle(c.db, c.tenantId, { nowMs: noonAfter(new Date(v.end).getTime() + 2 * 86400000), send: true }); };
afterEach(() => { for (const k of ["OUTBOUND_LIVE_ENABLED", "RESEND_API_KEY", "OUTBOUND_TEST_ALLOWLIST", "OUTBOUND_ALLOW_CONSENTED"]) delete process.env[k]; vi.restoreAllMocks(); });
const okFetch = () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "em_123" }), { status: 200 }));

describe("отправка через Resend: четыре замка", () => {
  it("все замки открыты и адрес в тестовом списке: письмо уходит, статус sent только по ответу Resend", async () => {
    const c = await setup(); await open(c); const f = okFetch();
    const r = await run(c);
    expect(r.sent).toBeGreaterThanOrEqual(1); expect(f).toHaveBeenCalled();
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(String(init.body)).to).toEqual(["client1@example.com"]);
  });
  it.each([
    ["флаг выключен", { OUTBOUND_LIVE_ENABLED: undefined }],
    ["нет ключа", { RESEND_API_KEY: undefined }],
    ["адрес не в тестовом списке", { OUTBOUND_TEST_ALLOWLIST: "other@example.com" }],
    ["пустой тестовый список", { OUTBOUND_TEST_ALLOWLIST: "" }],
    ["почта салона не включена", { __live: "0" }],
  ])("%s: сеть не вызывается, ничего не отправлено", async (_n, over) => {
    const c = await setup(); await open(c, over as Record<string, string | undefined>); const f = okFetch();
    const r = await run(c);
    expect(r.sent).toBe(0); expect(f).not.toHaveBeenCalled();
  });
  it("пилотный режим: адрес не в списке, но клиент записался сам — письмо уходит; без флага не уходит", async () => {
    const c = await setup(); await open(c, { OUTBOUND_TEST_ALLOWLIST: "other@example.com", OUTBOUND_ALLOW_CONSENTED: "true" }); const f = okFetch();
    const r = await run(c); expect(r.sent).toBeGreaterThanOrEqual(1); expect(f).toHaveBeenCalled();
  });
  it("Resend: постоянная ошибка (422) сразу failed, а не sent", async () => {
    const c = await setup(); await open(c); vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 422 }));
    const r = await run(c);
    expect(r.sent).toBe(0); expect(r.failed).toBeGreaterThanOrEqual(1);
  });
  it("Resend: временный сбой (500) ждёт и повторяется, затем после 5 попыток failed", async () => {
    const c = await setup(); await open(c); const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 500 }));
    const v = await visit(c); const base = new Date(v.end).getTime() + 2 * 86400000;
    let last = await runLifecycle(c.db, c.tenantId, { nowMs: noonAfter(base), send: true });
    expect(last.sent).toBe(0); expect(last.failed).toBe(0); expect(last.waiting).toBeGreaterThanOrEqual(1);
    const calls1 = f.mock.calls.length;
    const same = await runLifecycle(c.db, c.tenantId, { nowMs: noonAfter(base) + 1000, send: true }); // пауза ещё не прошла: не отправляем повторно
    expect(f.mock.calls.length).toBe(calls1); expect(same.sent).toBe(0);
    for (let i = 1; i <= 5; i++) last = await runLifecycle(c.db, c.tenantId, { nowMs: noonAfter(base) + i * 40 * 60_000, send: true });
    expect(last.failed + (await c.db.all("SELECT 1 FROM notifications WHERE status='failed'")).length).toBeGreaterThanOrEqual(1);
  });
  it("Resend: временный сбой, затем успех — письмо отправлено один раз", async () => {
    const c = await setup(); await open(c);
    let down = true; const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => down ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ id: "em_1" }), { status: 200 }));
    const v = await visit(c); const base = noonAfter(new Date(v.end).getTime() + 2 * 86400000);
    const a = await runLifecycle(c.db, c.tenantId, { nowMs: base, send: true }); expect(a.waiting).toBeGreaterThanOrEqual(1); expect(a.failed).toBe(0);
    down = false; const b = await runLifecycle(c.db, c.tenantId, { nowMs: base + 5 * 60_000, send: true }); expect(b.sent).toBeGreaterThanOrEqual(1);
    expect(f).toHaveBeenCalled();
  });
  it("ответ 200 без id не считается отправленным", async () => {
    const c = await setup(); await open(c); vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const r = await run(c); expect(r.sent).toBe(0);
  });
});

async function sign(secretRaw: BufferSource, id: string, ts: string, body: string) {
  const key = await crypto.subtle.importKey("raw", secretRaw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)))));
}
describe("вебхук Resend", () => {
  const raw = new Uint8Array(new ArrayBuffer(8)).map((_, i) => i + 1); const secret = "whsec_" + btoa(String.fromCharCode(...raw));
  it("подпись: верная проходит, чужая, старая и без заголовков нет", async () => {
    const ts = String(Math.floor(Date.now() / 1000)); const body = '{"type":"email.delivered"}';
    const sig = "v1," + await sign(raw, "msg_1", ts, body);
    expect(await verifySignature(secret, { id: "msg_1", ts, sig }, body)).toBe(true);
    expect(await verifySignature(secret, { id: "msg_1", ts, sig: "v1,AAAA" }, body)).toBe(false);
    expect(await verifySignature(secret, { id: "msg_1", ts, sig }, body + " ")).toBe(false);
    expect(await verifySignature(secret, { id: "msg_1", ts: String(Number(ts) - 4000), sig: "v1," + await sign(raw, "msg_1", String(Number(ts) - 4000), body) }, body)).toBe(false);
    expect(await verifySignature(secret, { id: null, ts: null, sig: null }, body)).toBe(false);
  });
  it("delivered обновляет доставку; повтор того же события игнорируется", async () => {
    const c = await setup(); await open(c); okFetch(); await run(c);
    const n = (await c.db.all<{ id: string }>("SELECT notification_id AS id FROM lifecycle_messages WHERE mode='sent' LIMIT 1"))[0];
    expect(n).toBeTruthy();
    const evt = { type: "email.delivered", data: { email_id: "em_123", to: ["client1@example.com"], tags: [{ name: "notification_id", value: n.id }] } };
    expect(await handleEvent(c.db, "evt_1", evt)).toBe("delivered");
    expect(await handleEvent(c.db, "evt_1", evt)).toBe("duplicate");
  });
  it("bounce и complaint вносят адрес в стоп-лист", async () => {
    const c = await setup(); await open(c); okFetch(); await run(c);
    const n = (await c.db.all<{ id: string }>("SELECT notification_id AS id FROM lifecycle_messages WHERE mode='sent' LIMIT 1"))[0];
    await handleEvent(c.db, "evt_b", { type: "email.bounced", data: { to: ["client1@example.com"], tags: { notification_id: n.id } } });
    expect(await isSuppressed(c.db, c.tenantId, "client1@example.com", false)).toBe(true);
  });
  it("входящее письмо сохраняется за салоном по адресу приёма; чужой адрес не сохраняется", async () => {
    const c = await setup(); await c.db.run("INSERT INTO tenant_outbound(tenant_id,email_live,inbound_address,updated_at) VALUES (?1,0,'inbox@mail.investios.dev','x')", [c.tenantId]);
    const e = { type: "email.received", data: { email_id: "in_1", from: "a@b.com", to: ["inbox@mail.investios.dev"], subject: "Привет" } };
    expect(await handleEvent(c.db, "evt_in", e, async () => "Текст письма")).toBe("inbound_saved");
    const r = await c.db.all<{ body_text: string }>("SELECT body_text FROM inbound_emails WHERE tenant_id=?1", [c.tenantId]);
    expect(r[0].body_text).toBe("Текст письма");
    expect(await handleEvent(c.db, "evt_in2", { ...e, data: { ...e.data, email_id: "in_2", to: ["x@y.com"] } })).toBe("no_tenant");
  });
  it("ошибка получения тела письма не теряет само письмо", async () => {
    const c = await setup(); await c.db.run("INSERT INTO tenant_outbound(tenant_id,email_live,inbound_address,updated_at) VALUES (?1,0,'inbox@mail.investios.dev','x')", [c.tenantId]);
    await handleEvent(c.db, "evt_x", { type: "email.received", data: { email_id: "in_9", from: "a@b.com", to: "inbox@mail.investios.dev", subject: "s" } }, async () => { throw new Error("net"); });
    expect((await c.db.all("SELECT 1 FROM inbound_emails")).length).toBe(1);
  });
});
