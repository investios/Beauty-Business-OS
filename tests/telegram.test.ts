import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability, ownerSetStatus } from "@/lib/booking";
import { handleUpdate, makeOwnerLinkCode, ensureOwnerLinkCode, pickChannel, getOwnerChannels, setOwnerChannels, type TgCall } from "@/lib/telegram";
import { runLifecycle } from "@/lib/lifecycle";
import { runOwnerAlerts, setOwnerEmail } from "@/lib/owner-alerts";

type Ctx = Awaited<ReturnType<typeof setup>>;
function fake() {
  const sent: { method: string; p: any }[] = [];
  const call: TgCall = async (method, p) => { sent.push({ method, p }); return { ok: true, result: { message_id: 1 } }; };
  const texts = () => sent.filter((s) => s.method === "sendMessage").map((s) => s.p.text as string);
  const last = () => sent.filter((s) => s.method === "sendMessage").at(-1)!.p;
  return { call, sent, texts, last };
}
let uid = 0;
const msg = (chat: number, text: string, extra = {}) => ({ update_id: ++uid, message: { chat: { id: chat, type: "private" }, from: { id: chat, first_name: "Анна", language_code: "ru" }, text, ...extra } });
const tap = (chat: number, data: string, kbd?: any) => ({ update_id: ++uid, callback_query: { id: "cb" + uid, data, from: { id: chat, first_name: "Анна", language_code: "ru" }, message: { chat: { id: chat, type: "private" }, reply_markup: kbd } } });
async function enable(c: Ctx) { await c.db.run("INSERT INTO tenant_telegram(tenant_id,enabled,bot_username,updated_at) VALUES (?1,1,'mila_test_bot','x')", [c.tenantId]); }
const T = (c: Ctx, u: any, f: ReturnType<typeof fake>) => handleUpdate(c.db, c.tenantId, u, f.call, NOW);

async function toSlotButton(c: Ctx, f: ReturnType<typeof fake>, chat: number) {
  await T(c, msg(chat, "/start"), f);
  await T(c, msg(chat, "Хочу записаться на консультацию"), f);
  const kbd = f.last().reply_markup;
  expect(kbd.inline_keyboard.flat().length).toBeGreaterThan(0);
  return kbd;
}

describe("бот Telegram: общение и запись", () => {
  it("/start показывает, что это ИИ, и кнопку «Записаться»", async () => {
    const c = await setup(); const f = fake();
    await T(c, msg(1, "/start"), f);
    expect(f.texts()[0]).toMatch(/ИИ|консультант/i);
    expect(f.last().reply_markup.inline_keyboard[0][0].callback_data).toBe("b:book");
  });
  it("полная запись: время, имя, email, согласия, подтверждение; клиент и оба согласия созданы", async () => {
    const c = await setup(); const f = fake();
    const kbd = await toSlotButton(c, f, 1005);
    await T(c, tap(1005, "o:0", kbd), f);
    expect(f.last().text).toMatch(/называть/);
    await T(c, tap(1005, "n:u"), f);
    expect(f.last().text).toMatch(/почту|email/i);
    await T(c, msg(1005, "не email"), f);
    expect(f.last().text).toMatch(/в адресе что-то потерялось/);
    await T(c, msg(1005, "Anna@Example.com"), f);
    expect(f.last().text).toMatch(/согласие/);
    await T(c, tap(1005, "k:y"), f);
    await T(c, tap(1005, "m:y"), f);
    expect(f.last().text).toMatch(/вы у .+|вы записаны/);
    expect(f.last().text).toMatch(/почту/);
    const cl = await c.db.all<{ name: string; contact: string }>("SELECT name,contact FROM clients");
    expect(cl).toEqual([{ name: "Анна", contact: "anna@example.com" }]);
    expect((await c.db.all("SELECT purpose FROM consents ORDER BY purpose")).map((x: any) => x.purpose)).toEqual(["marketing", "service"]);
    const idn = await c.db.all<{ client_id: string }>("SELECT client_id FROM channel_identities");
    expect(idn[0].client_id).toBeTruthy();
  });
  it("без email: контакт tg:ID, без согласия на рассылки; отказ от согласия записи не создаёт", async () => {
    const c = await setup(); const f = fake();
    let kbd = await toSlotButton(c, f, 1006);
    await T(c, tap(1006, "o:0", kbd), f); await T(c, tap(1006, "n:u"), f); await T(c, tap(1006, "e:skip"), f);
    await T(c, tap(1006, "k:y"), f); await T(c, tap(1006, "m:n"), f);
    expect((await c.db.all<{ contact: string }>("SELECT contact FROM clients"))[0].contact).toBe("tg:1006");
    expect((await c.db.all("SELECT purpose FROM consents")).map((x: any) => x.purpose)).toEqual(["service"]);
    const g = fake(); kbd = await toSlotButton(c, g, 1007);
    await T(c, tap(1007, "o:1", kbd), g); await T(c, tap(1007, "n:u"), g); await T(c, tap(1007, "e:skip"), g); await T(c, tap(1007, "k:n"), g);
    expect(g.last().text).toMatch(/Без этого записать/);
    expect(await c.db.all("SELECT 1 FROM clients")).toHaveLength(1);
  });
  it("«перенести» от известного клиента: ссылку управления подставляет сам бот", async () => {
    const c = await setup(); const f = fake();
    const kbd = await toSlotButton(c, f, 1008);
    await T(c, tap(1008, "o:2", kbd), f); await T(c, tap(1008, "n:u"), f); await T(c, tap(1008, "e:skip"), f); await T(c, tap(1008, "k:y"), f); await T(c, tap(1008, "m:n"), f);
    await T(c, msg(1008, "Хочу отменить запись"), f);
    expect(f.last().text).toMatch(/Отменить|отмен/i);
    expect(f.last().reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data[0])).toEqual(["c", "d"]);
  });
  it("R0-02: чужой email в боте не открывает историю клиента", async () => {
    const c = await setup(); const f = fake();
    const slots = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: slots[20].startUtc, client: { name: "Victim", contact: "victim@example.com", locale: "en" }, idempotencyKey: key(), consentService: true, now: NOW });
    const kbd = await toSlotButton(c, f, 1020);
    await T(c, tap(1020, "o:0", kbd), f); await T(c, tap(1020, "n:u"), f); await T(c, msg(1020, "Victim@Example.com"), f); await T(c, tap(1020, "k:y"), f); await T(c, tap(1020, "m:n"), f);
    const idn = await c.db.all<{ client_id: string | null }>("SELECT client_id FROM channel_identities WHERE external_id='1020'");
    expect(idn[0].client_id).toBeNull();
    expect(await c.db.all("SELECT 1 FROM audit_events WHERE action='identity.unverified_contact'")).toHaveLength(1);
    await T(c, msg(1020, "Хочу отменить запись"), f);
    expect(f.texts().join("\n")).not.toMatch(/token=/);
  });
  it("/stop отключает предложения", async () => {
    const c = await setup(); const f = fake();
    const kbd = await toSlotButton(c, f, 1009);
    await T(c, tap(1009, "o:0", kbd), f); await T(c, tap(1009, "n:u"), f); await T(c, tap(1009, "e:skip"), f); await T(c, tap(1009, "k:y"), f); await T(c, tap(1009, "m:y"), f);
    await T(c, msg(1009, "/stop"), f);
    expect(await c.db.all("SELECT 1 FROM suppressions WHERE contact_norm='tg:1009'")).toHaveLength(1);
  });
  it("не личный чат и пустое обновление игнорируются; блокировка бота помечается", async () => {
    const c = await setup(); const f = fake();
    expect(await T(c, { update_id: 900, message: { chat: { id: -5, type: "group" }, text: "hi" } }, f)).toBe("ignored");
    await T(c, msg(10011, "/start"), f);
    await T(c, { update_id: 901, my_chat_member: { chat: { id: 10011, type: "private" }, new_chat_member: { status: "kicked" } } }, f);
    expect((await c.db.all<{ blocked: number }>("SELECT blocked FROM channel_identities"))[0].blocked).toBe(1);
  });
});

describe("каналы писем", () => {
  async function tgClient(c: Ctx, email: boolean) {
    const f = fake(); const kbd = await toSlotButton(c, f, 10020);
    await T(c, tap(10020, "o:0", kbd), f); await T(c, tap(10020, "n:u"), f);
    if (email) { await T(c, msg(10020, "anna@example.com"), f); } else await T(c, tap(10020, "e:skip"), f);
    await T(c, tap(10020, "k:y"), f); await T(c, tap(10020, "m:y"), f);
    return (await c.db.all<{ id: string; contact: string }>("SELECT id,contact FROM clients"))[0];
  }
  it("есть Telegram и почта: напоминания в Telegram, подтверждение и отзыв на почту", async () => {
    const c = await setup(); await enable(c); const cl = await tgClient(c, true);
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "reminder_1h")).toEqual({ channel: "telegram", to: "10020" });
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "followup")).toEqual({ channel: "telegram", to: "10020" });
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "booking_confirmation")).toEqual({ channel: "email", to: "anna@example.com" });
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "review_request")).toEqual({ channel: "email", to: "anna@example.com" });
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "referral_invite")).toEqual({ channel: "email", to: "anna@example.com" });
  });
  it("только Telegram: всё идёт в Telegram; после блокировки бота письма не уходят", async () => {
    const c = await setup(); await enable(c); const cl = await tgClient(c, false);
    expect((await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "booking_confirmation"))?.channel).toBe("telegram");
    await c.db.run("UPDATE channel_identities SET blocked=1");
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "reminder_1h")).toBeNull();
  });
  it("клиент с телефоном без Telegram письма не получает (как раньше)", async () => {
    const c = await setup(); await enable(c);
    const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { name: "Т", contact: "+353871234567", locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
    const cl = (await c.db.all<{ id: string; contact: string }>("SELECT id,contact FROM clients"))[0];
    expect(await pickChannel(c.db, c.tenantId, cl.id, cl.contact, "reminder_1h")).toBeNull();
  });
  it("подтверждение записи клиента только из Telegram обрабатывается рассылкой, а не пропускается", async () => {
    const c = await setup(); await enable(c); await tgClient(c, false);
    const r = await runLifecycle(c.db, c.tenantId, { nowMs: NOW.getTime() - 60000 });
    expect(r.simulated).toBeGreaterThanOrEqual(1);
    expect(r.skipped).toBe(0);
  });
});

describe("уведомления мастеру в Telegram", () => {
  it("привязка одним нажатием по ссылке из CRM: /start master_КОД", async () => {
    const c = await setup(); const f = fake();
    const code = await ensureOwnerLinkCode(c.db, c.tenantId, NOW);
    expect(await ensureOwnerLinkCode(c.db, c.tenantId, NOW)).toBe(code);
    expect(await T(c, msg(10090, `/start master_${code}`), f)).toBe("master_bound");
    expect(await getOwnerChannels(c.db, c.tenantId)).toMatchObject({ telegram: 1, telegram_chat_id: "10090" });
    expect(await T(c, msg(10091, "/start master_123456"), f)).toBe("master_bad");
  });
  it("привязка по коду: верный код привязывает, неверный и повторный нет", async () => {
    const c = await setup(); const f = fake();
    const code = await makeOwnerLinkCode(c.db, c.tenantId, NOW);
    await T(c, msg(10077, "/master 000000"), f);
    expect(f.last().text).toMatch(/не подошёл/);
    await T(c, msg(10077, `/master ${code}`), f);
    expect(f.last().text).toMatch(/Готово/);
    expect(await getOwnerChannels(c.db, c.tenantId)).toMatchObject({ telegram: 1, telegram_chat_id: "10077" });
    await T(c, msg(10078, `/master ${code}`), f);
    expect((await getOwnerChannels(c.db, c.tenantId)).telegram_chat_id).toBe("10077");
  });
  it("уведомление уходит и в Telegram без почты; выключенные каналы пропускаются", async () => {
    const c = await setup();
    const s = (await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 5 }))[0];
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s.startUtc, client: { ...person(3), locale: "ru" }, idempotencyKey: key(), consentService: true, now: NOW });
    expect((await runOwnerAlerts(c.db, c.tenantId, NOW.getTime())).skipped).toBe(true);
    await c.db.run("INSERT INTO owner_channels(tenant_id,email,telegram,telegram_chat_id,updated_at) VALUES (?1,0,1,'10077','x')", [c.tenantId]);
    const r = await runOwnerAlerts(c.db, c.tenantId, NOW.getTime());
    expect(r.skipped).toBe(false); expect(r.simulated + r.sent).toBe(1);
    await setOwnerChannels(c.db, c.tenantId, true, true); await setOwnerEmail(c.db, c.tenantId, "me@example.com");
    expect((await getOwnerChannels(c.db, c.tenantId)).email).toBe(1);
  });
});
