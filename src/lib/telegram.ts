import { extractLinks } from "./links";
import { auditStmt, nowIso, one, uuid, type Db } from "./db";
import { MockTransport, type MessageTransport, type OutMessage, type TransportResult } from "./transport";
import { handleMessage, startConversation, type AiReply, type Locale } from "./ai";
import { CANCEL_RE, RESCHEDULE_RE, chooseSlot, confirmAction, declineAction, parseManageRef } from "./ai-actions";
import { BookingError, createBooking } from "./booking";
import { captureReviewByClient } from "./review-reply";
import { suppress } from "./suppression";
import { SITE_URL } from "./seo";

/* ---------- API Telegram ---------- */
export type TgResp = { ok: boolean; result?: any; error_code?: number; description?: string };
export type TgCall = (method: string, payload: Record<string, unknown>) => Promise<TgResp>;
export const realCall = (token: string): TgCall => async (method, payload) => {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    return (await r.json()) as TgResp;
  } catch (e) { return { ok: false, description: e instanceof Error ? e.message : "network" }; }
};

/** Живая отправка в Telegram разрешена, только если есть токен бота, общий флаг отправки и бот включён для салона */
export async function telegramLive(db: Db, tenantId: string): Promise<boolean> {
  if (!process.env.TELEGRAM_BOT_TOKEN || process.env.OUTBOUND_LIVE_ENABLED !== "true") return false;
  return !!(await one(db, "SELECT 1 x FROM tenant_telegram WHERE tenant_id=?1 AND enabled=1", [tenantId]).catch(() => null));
}
export async function botUsername(db: Db, tenantId: string): Promise<string | null> {
  return (await one<{ bot_username: string | null }>(db, "SELECT bot_username FROM tenant_telegram WHERE tenant_id=?1", [tenantId]).catch(() => null))?.bot_username ?? null;
}

export class TelegramTransport implements MessageTransport {
  readonly name = "telegram";
  constructor(private db: Db, private call: TgCall) {}
  async send(m: OutMessage): Promise<TransportResult> {
    const ex = extractLinks(m.body), text = m.subject ? `${m.subject}\n\n${ex.text}` : ex.text;
    const r = await this.call("sendMessage", { chat_id: m.to, text: clip(text), disable_web_page_preview: true, ...(ex.links.length ? { reply_markup: { inline_keyboard: ex.links.map((l) => [{ text: l.label, url: l.url }]) } } : {}) });
    if (r.ok) return { status: "sent", transport: this.name, providerId: String(r.result?.message_id ?? "") };
    if (r.error_code === 403) await this.db.run("UPDATE channel_identities SET blocked=1,updated_at=?3 WHERE tenant_id=?1 AND channel='telegram' AND external_id=?2", [m.tenantId, m.to, nowIso()]);
    return { status: "failed", transport: this.name, error: r.error_code === 403 ? "blocked_by_user" : (r.description ?? "telegram_error") };
  }
}
export async function telegramTransportFor(db: Db, tenantId: string): Promise<MessageTransport> {
  if (!(await telegramLive(db, tenantId))) return new MockTransport("telegram_not_live");
  return new TelegramTransport(db, realCall(process.env.TELEGRAM_BOT_TOKEN!));
}

/* ---------- Выбор канала для письма ---------- */
/** Почта это «архив»: подтверждение, просьба об отзыве, ссылка для друзей. Telegram: живое общение, напоминания, «как ощущения», приглашение записаться снова.
 *  Нет предпочтительного канала у клиента, берём второй. Нет ни одного, письмо пропускается. */
const TG_FIRST = new Set(["reminder_24h", "reminder_2d", "reminder_morning", "reminder_1h", "followup", "rebook"]);
export async function pickChannel(db: Db, tenantId: string, clientId: string, contact: string, kind: string): Promise<{ channel: "email"; to: string } | { channel: "telegram"; to: string } | null> {
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact);
  const tg = await one<{ external_id: string }>(db,
    `SELECT i.external_id FROM channel_identities i JOIN tenant_telegram t ON t.tenant_id=i.tenant_id AND t.enabled=1
     WHERE i.tenant_id=?1 AND i.client_id=?2 AND i.channel='telegram' AND i.blocked=0 LIMIT 1`, [tenantId, clientId]).catch(() => null);
  const e = emailOk ? ({ channel: "email", to: contact } as const) : null, t = tg ? ({ channel: "telegram", to: tg.external_id } as const) : null;
  return TG_FIRST.has(kind) ? (t ?? e) : (e ?? t);
}

/* ---------- Тексты бота ---------- */
type L3 = Record<Locale, string>;
const T = {
  start: { ru: "Здравствуйте! Напишите, что вас интересует, или нажмите «Записаться».", en: "Hello! Tell me what you are interested in, or tap “Book”.", uk: "Вітаємо! Напишіть, що вас цікавить, або натисніть «Записатися»." } as L3,
  book: { ru: "Записаться", en: "Book", uk: "Записатися" } as L3,
  bookText: { ru: "Хочу записаться на консультацию", en: "I want to book a consultation", uk: "Хочу записатися на консультацію" } as L3,
  askName: { ru: "Как к вам обращаться? Напишите имя или нажмите кнопку.", en: "What should I call you? Type your name or tap the button.", uk: "Як до вас звертатися? Напишіть ім'я або натисніть кнопку." } as L3,
  askEmail: { ru: "По желанию оставьте email: подтверждение записи придёт и на почту. Если не нужно, нажмите «Пропустить».", en: "If you like, leave your email: the booking confirmation will also reach your inbox. Otherwise tap “Skip”.", uk: "За бажанням залиште email: підтвердження запису прийде і на пошту. Якщо не потрібно, натисніть «Пропустити»." } as L3,
  badEmail: { ru: "Это не похоже на email. Напишите адрес вида name@mail.com или нажмите «Пропустить».", en: "That does not look like an email. Type an address like name@mail.com or tap “Skip”.", uk: "Це не схоже на email. Напишіть адресу виду name@mail.com або натисніть «Пропустити»." } as L3,
  skip: { ru: "Пропустить", en: "Skip", uk: "Пропустити" } as L3,
  consent: { ru: "Чтобы записать вас, нужно ваше согласие на обработку имени и контактов для записи и напоминаний. Подробности: {url}", en: "To book you in, I need your consent to process your name and contacts for the booking and reminders. Details: {url}", uk: "Щоб записати вас, потрібна ваша згода на обробку імені та контактів для запису й нагадувань. Подробиці: {url}" } as L3,
  consentYes: { ru: "Согласна(ен)", en: "I agree", uk: "Погоджуюсь" } as L3,
  consentNo: { ru: "Нет", en: "No", uk: "Ні" } as L3,
  consentDeclined: { ru: "Без согласия я не могу записать. Если передумаете, напишите мне снова.", en: "Without consent I cannot book you in. If you change your mind, write to me again.", uk: "Без згоди я не можу записати. Якщо передумаєте, напишіть мені знову." } as L3,
  askMarketing: { ru: "Присылать иногда приглашение записаться снова и личную ссылку для друзей? Это необязательно, отказаться можно командой /stop.", en: "May I occasionally send an invitation to book again and a personal link for friends? Optional; you can opt out with /stop.", uk: "Надсилати іноді запрошення записатися знову та особисте посилання для друзів? Це необов'язково, відмовитися можна командою /stop." } as L3,
  yes: { ru: "Да", en: "Yes", uk: "Так" } as L3,
  no: { ru: "Нет", en: "No", uk: "Ні" } as L3,
  confirmReturning: { ru: "Записать вас на {when}?", en: "Book you for {when}?", uk: "Записати вас на {when}?" } as L3,
  booked: { ru: "Записала вас: {when}. Чтобы перенести или отменить запись, напишите мне «перенести» или «отменить».", en: "You are booked: {when}. To change or cancel, write “reschedule” or “cancel”.", uk: "Записала вас: {when}. Щоб перенести або скасувати запис, напишіть «перенести» або «скасувати»." } as L3,
  bookedMail: { ru: " Подтверждение придёт и на почту.", en: " A confirmation will also arrive by email.", uk: " Підтвердження прийде і на пошту." } as L3,
  taken: { ru: "Это время только что заняли. Нажмите «Записаться», и я покажу свободное.", en: "That slot has just been taken. Tap “Book” and I will show what is free.", uk: "Цей час щойно зайняли. Натисніть «Записатися», і я покажу вільне." } as L3,
  fail: { ru: "Не получилось записать. Попробуйте ещё раз или напишите мастеру.", en: "I could not book that. Please try again or write to the specialist.", uk: "Не вдалося записати. Спробуйте ще раз або напишіть майстру." } as L3,
  confirm: { ru: "Подтвердить", en: "Confirm", uk: "Підтвердити" } as L3,
  dismiss: { ru: "Не нужно", en: "Never mind", uk: "Не потрібно" } as L3,
  dismissed: { ru: "Хорошо, ничего не меняю.", en: "Okay, nothing changed.", uk: "Добре, нічого не змінюю." } as L3,
  reviewThanks: { ru: "Спасибо за отзыв! Мастер его прочитает.", en: "Thank you for the review! Your specialist will read it.", uk: "Дякуємо за відгук! Майстер його прочитає." } as L3,
  stopped: { ru: "Хорошо, предложения больше не присылаю. Напоминания о записи будут приходить.", en: "Okay, no more offers. Booking reminders will still arrive.", uk: "Добре, пропозицій більше не надсилаю. Нагадування про запис надходитимуть." } as L3,
  masterOk: { ru: "Готово: уведомления о записях и ответах клиентов теперь приходят сюда.", en: "Done: notifications about bookings and client replies now arrive here.", uk: "Готово: сповіщення про записи та відповіді клієнтів тепер надходять сюди." } as L3,
  masterBad: { ru: "Код не подошёл или устарел. Получите новый в разделе «Настройки» CRM.", en: "The code is wrong or expired. Get a new one in the CRM Settings.", uk: "Код не підійшов або застарів. Отримайте новий у розділі «Налаштування» CRM." } as L3,
  textOnly: { ru: "Я понимаю только текст. Напишите словами, пожалуйста.", en: "I only understand text. Please write in words.", uk: "Я розумію лише текст. Напишіть словами, будь ласка." } as L3,
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const clip = (s: string) => (s.length > 4000 ? s.slice(0, 3990) + "…" : s);
const toLocale = (code?: string | null): Locale => (code?.startsWith("uk") ? "uk" : code?.startsWith("en") ? "en" : "ru");

/* ---------- Состояние чата ---------- */
type Opt = { startUtc: string; serviceId: string; actionId?: string };
type Flow = { step: "name" | "email" | "consent" | "marketing" | "confirm"; startUtc: string; serviceId: string; label: string; name?: string; contact?: string; marketing?: boolean };
type State = { opts?: Opt[]; flow?: Flow | null; profile?: { name: string; contact: string; marketing: boolean } };
type Identity = { id: string; external_id: string; client_id: string | null; conversation_id: string | null; locale: Locale; state: State };

async function loadIdentity(db: Db, tenantId: string, chatId: string, locale: Locale): Promise<Identity> {
  const r = await one<{ id: string; external_id: string; client_id: string | null; conversation_id: string | null; locale: string; state: string }>(db, "SELECT id,external_id,client_id,conversation_id,locale,state FROM channel_identities WHERE tenant_id=?1 AND channel='telegram' AND external_id=?2", [tenantId, chatId]);
  if (r) { await db.run("UPDATE channel_identities SET blocked=0 WHERE id=?1 AND blocked=1", [r.id]); return { ...r, locale: r.locale as Locale, state: JSON.parse(r.state || "{}") }; }
  const id = uuid(), t = nowIso();
  await db.run("INSERT INTO channel_identities(id,tenant_id,channel,external_id,locale,created_at,updated_at) VALUES (?1,?2,'telegram',?3,?4,?5,?5)", [id, tenantId, chatId, locale, t]);
  return { id, external_id: chatId, client_id: null, conversation_id: null, locale, state: {} };
}
const save = (db: Db, i: Identity) => db.run("UPDATE channel_identities SET client_id=?2,conversation_id=?3,locale=?4,state=?5,updated_at=?6 WHERE id=?1", [i.id, i.client_id, i.conversation_id, i.locale, JSON.stringify(i.state), nowIso()]);

type Btn = { text: string; data: string };
const kb = (rowsB: Btn[][]) => ({ inline_keyboard: rowsB.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data }))) });

/* ---------- Обработка обновления ---------- */
export type TgUpdate = { update_id?: number; message?: any; callback_query?: any; my_chat_member?: any };

export async function handleUpdate(db: Db, tenantId: string, upd: TgUpdate, call: TgCall, now = new Date()): Promise<string> {
  if (upd.my_chat_member) {
    const m = upd.my_chat_member;
    if (m.chat?.type === "private" && (m.new_chat_member?.status === "kicked" || m.new_chat_member?.status === "left"))
      await db.run("UPDATE channel_identities SET blocked=1,updated_at=?3 WHERE tenant_id=?1 AND channel='telegram' AND external_id=?2", [tenantId, String(m.chat.id), nowIso()]);
    return "member_status";
  }
  const cb = upd.callback_query, msg = cb?.message ?? upd.message;
  if (!msg || msg.chat?.type !== "private") return "ignored";
  const chatId = String(msg.chat.id), from = cb?.from ?? upd.message?.from ?? {};
  const idn = await loadIdentity(db, tenantId, chatId, toLocale(from.language_code));
  const l = idn.locale;
  const say = async (text: string, buttons?: Btn[][]) => { const r = await call("sendMessage", { chat_id: chatId, text: clip(text), disable_web_page_preview: true, ...(buttons ? { reply_markup: kb(buttons) } : {}) }); if (r.error_code === 403) await db.run("UPDATE channel_identities SET blocked=1 WHERE id=?1", [idn.id]); };
  const done = async (result: string) => { await save(db, idn); return result; };

  const ensureConversation = async () => {
    if (!idn.conversation_id) {
      const c = await startConversation(db, { tenantId, locale: l, channel: "telegram", source: { channel: "telegram" } });
      idn.conversation_id = c.conversationId;
      await say(c.message);
    }
    return idn.conversation_id!;
  };
  const showReply = async (r: AiReply) => {
    const parts = [r.message];
    for (const a of r.articles ?? []) if (!a.draft) parts.push(`${a.title}: ${a.href.startsWith("http") ? a.href : SITE_URL + a.href}`);
    const buttons: Btn[][] = [];
    if (r.slots?.length) {
      idn.state.opts = r.slots.map((s) => ({ startUtc: s.startUtc, serviceId: s.serviceId, actionId: s.actionId }));
      for (let i = 0; i < r.slots.length; i += 2) buttons.push(r.slots.slice(i, i + 2).map((s, j) => ({ text: s.label, data: `o:${i + j}` })));
    }
    if (r.pending) buttons.push([{ text: T.confirm[l], data: `c:${r.pending.id}` }, { text: T.dismiss[l], data: `d:${r.pending.id}` }]);
    await say(parts.join("\n\n"), buttons.length ? buttons : undefined);
  };
  const ask = async (text: string, conv?: string) => {
    const convId = conv ?? (await ensureConversation());
    let t = text;
    // Клиент известен по чату: ссылку управления записью подставляем сами, чтобы не просить её у клиента
    if ((CANCEL_RE.test(t) || RESCHEDULE_RE.test(t)) && !parseManageRef(t) && idn.client_id) {
      const a = await one<{ id: string; manage_token: string }>(db, "SELECT id,manage_token FROM appointments WHERE tenant_id=?1 AND client_id=?2 AND status='confirmed' AND start_at>?3 ORDER BY start_at LIMIT 1", [tenantId, idn.client_id, now.toISOString()]);
      if (a) t = `${t} manage/${a.id}?token=${a.manage_token}`;
    }
    await showReply(await handleMessage(db, { tenantId, conversationId: convId, text: t, localeHint: l, now }));
  };

  /* --- запись внутри чата --- */
  const startFlow = async (o: Opt, label: string) => {
    const f: Flow = { step: "name", startUtc: o.startUtc, serviceId: o.serviceId, label };
    idn.state.flow = f;
    const p = idn.state.profile;
    if (p) { f.name = p.name; f.contact = p.contact; f.marketing = p.marketing; f.step = "confirm"; await say(fill(T.confirmReturning[l], { when: label }), [[{ text: T.yes[l], data: "ok:y" }, { text: T.no[l], data: "ok:n" }]]); return; }
    await say(T.askName[l], from.first_name ? [[{ text: String(from.first_name).slice(0, 40), data: "n:u" }]] : undefined);
  };
  const book = async (f: Flow) => {
    idn.state.flow = null;
    try {
      const r = await createBooking(db, { tenantId, serviceId: f.serviceId, startsAtUtc: f.startUtc, client: { name: f.name!, contact: f.contact!, locale: l }, idempotencyKey: `tg:${chatId}:${f.startUtc}`, consentService: true, consentMarketing: !!f.marketing, source: { channel: "telegram" }, trustedChannel: true, now });
      const a = await one<{ client_id: string }>(db, "SELECT client_id FROM appointments WHERE id=?1", [r.appointmentId]);
      idn.client_id = a?.client_id ?? idn.client_id;
      idn.state.profile = { name: f.name!, contact: f.contact!, marketing: !!f.marketing };
      if (idn.conversation_id && idn.client_id) await db.run("UPDATE conversations SET client_id=?2 WHERE id=?1 AND client_id IS NULL", [idn.conversation_id, idn.client_id]).catch(() => {});
      await say(fill(T.booked[l], { when: f.label }) + (f.contact!.includes("@") ? T.bookedMail[l] : ""));
    } catch (e) {
      if (e instanceof BookingError && (e.code === "slot_taken" || e.code === "slot_unavailable")) await say(T.taken[l], [[{ text: T.book[l], data: "b:book" }]]);
      else { console.error("telegram booking error", e instanceof Error ? e.message : e); await say(T.fail[l]); }
    }
  };
  const nextAfterContact = async (f: Flow) => { f.step = "consent"; await say(fill(T.consent[l], { url: `${SITE_URL}/${l}/privacy` }), [[{ text: T.consentYes[l], data: "k:y" }, { text: T.consentNo[l], data: "k:n" }]]); };

  /* --- нажатия кнопок --- */
  if (cb) {
    await call("answerCallbackQuery", { callback_query_id: cb.id });
    const d = String(cb.data ?? ""), f = idn.state.flow;
    if (d === "b:book") { await ask(T.bookText[l]); return done("book"); }
    const om = d.match(/^o:(\d+)$/);
    if (om) {
      const o = idn.state.opts?.[Number(om[1])];
      if (!o) { await say(T.taken[l], [[{ text: T.book[l], data: "b:book" }]]); return done("stale"); }
      const label = cb.message?.reply_markup?.inline_keyboard?.flat().find((b: any) => b.callback_data === d)?.text ?? o.startUtc;
      if (o.actionId) {
        const out = await chooseSlot(db, { tenantId, conversationId: idn.conversation_id!, actionId: o.actionId, startUtc: o.startUtc, locale: l, now });
        await say(out.message, out.pending ? [[{ text: T.confirm[l], data: `c:${out.pending.id}` }, { text: T.dismiss[l], data: `d:${out.pending.id}` }]] : undefined);
      } else await startFlow(o, label);
      return done("slot");
    }
    const cm = d.match(/^([cd]):([0-9a-f-]{36})$/);
    if (cm && idn.conversation_id) {
      if (cm[1] === "c") await say((await confirmAction(db, { tenantId, conversationId: idn.conversation_id, actionId: cm[2], locale: l, now })).message);
      else { await declineAction(db, { tenantId, conversationId: idn.conversation_id, actionId: cm[2], locale: l }); await say(T.dismissed[l]); }
      return done("action");
    }
    if (f) {
      if (d === "n:u" && f.step === "name") { f.name = String(from.first_name ?? "").slice(0, 100) || "—"; f.step = "email"; await say(T.askEmail[l], [[{ text: T.skip[l], data: "e:skip" }]]); }
      else if (d === "e:skip" && f.step === "email") { f.contact = `tg:${chatId}`; await nextAfterContact(f); }
      else if (d === "k:y" && f.step === "consent") { f.step = "marketing"; await say(T.askMarketing[l], [[{ text: T.yes[l], data: "m:y" }, { text: T.no[l], data: "m:n" }]]); }
      else if (d === "k:n" && f.step === "consent") { idn.state.flow = null; await say(T.consentDeclined[l]); }
      else if ((d === "m:y" || d === "m:n") && f.step === "marketing") { f.marketing = d === "m:y"; await book(f); }
      else if (d === "ok:y" && f.step === "confirm") await book(f);
      else if (d === "ok:n" && f.step === "confirm") { idn.state.flow = null; await say(T.dismissed[l]); }
    }
    return done("callback");
  }

  /* --- текст --- */
  const text = String(upd.message?.text ?? "").trim();
  if (!text) { await say(T.textOnly[l]); return done("no_text"); }
  const cmd = text.match(/^\/(\w+)(?:@\w+)?\s*(.*)$/);
  if (cmd) {
    const c = cmd[1].toLowerCase(), arg = cmd[2].trim();
    if (c === "start" && /^master_\d{6}$/.test(arg)) { // мастер нажал ссылку из CRM: привязываем его чат без кодов вручную
      const ok = await bindOwner(db, tenantId, chatId, arg.slice(7), now);
      await say(ok ? T.masterOk[l] : T.masterBad[l]);
      return done(ok ? "master_bound" : "master_bad");
    }
    if (c === "start") {
      idn.conversation_id = null; idn.state.flow = null;
      await ensureConversation();
      await say(T.start[l], [[{ text: T.book[l], data: "b:book" }]]);
      return done("start");
    }
    if (c === "master") {
      const ok = await bindOwner(db, tenantId, chatId, arg, now);
      await say(ok ? T.masterOk[l] : T.masterBad[l]);
      return done(ok ? "master_bound" : "master_bad");
    }
    if (c === "stop") {
      if (idn.client_id) { const cl = await one<{ contact: string }>(db, "SELECT contact FROM clients WHERE id=?1", [idn.client_id]); if (cl) await suppress(db, tenantId, cl.contact, "unsubscribe"); }
      if (idn.state.profile) idn.state.profile.marketing = false;
      await say(T.stopped[l]);
      return done("stop");
    }
  }
  const f = idn.state.flow;
  if (f?.step === "name") { f.name = text.slice(0, 100); f.step = "email"; await say(T.askEmail[l], [[{ text: T.skip[l], data: "e:skip" }]]); return done("flow_name"); }
  if (f?.step === "email") {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) { await say(T.badEmail[l], [[{ text: T.skip[l], data: "e:skip" }]]); return done("flow_bad_email"); }
    f.contact = text.toLowerCase(); await nextAfterContact(f); return done("flow_email");
  }
  if (idn.client_id && (await captureReviewByClient(db, tenantId, idn.client_id, text)) === "review_saved") { await say(T.reviewThanks[l]); return done("review_saved"); }
  await ask(text);
  return done("ai");
}

/* ---------- Привязка чата мастера ---------- */
/** Действующий код привязки или новый, если прежнего нет или он устарел */
export async function ensureOwnerLinkCode(db: Db, tenantId: string, now = new Date()): Promise<string> {
  const r = await one<{ link_code: string | null; link_code_expires: string | null }>(db, "SELECT link_code,link_code_expires FROM owner_channels WHERE tenant_id=?1", [tenantId]).catch(() => null);
  if (r?.link_code && r.link_code_expires && new Date(r.link_code_expires).getTime() > now.getTime() + 5 * 60000) return r.link_code;
  return makeOwnerLinkCode(db, tenantId, now);
}
export async function makeOwnerLinkCode(db: Db, tenantId: string, now = new Date()): Promise<string> {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await db.run("INSERT INTO owner_channels(tenant_id,link_code,link_code_expires,updated_at) VALUES (?1,?2,?3,?4) ON CONFLICT(tenant_id) DO UPDATE SET link_code=?2,link_code_expires=?3,updated_at=?4", [tenantId, code, new Date(now.getTime() + 60 * 60000).toISOString(), nowIso()]);
  return code;
}
async function bindOwner(db: Db, tenantId: string, chatId: string, code: string, now: Date): Promise<boolean> {
  const r = await one<{ link_code: string | null; link_code_expires: string | null }>(db, "SELECT link_code,link_code_expires FROM owner_channels WHERE tenant_id=?1", [tenantId]);
  if (!r?.link_code || !code || r.link_code !== code || !r.link_code_expires || new Date(r.link_code_expires) < now) return false;
  await db.batch([
    { sql: "UPDATE owner_channels SET telegram=1,telegram_chat_id=?2,link_code=NULL,link_code_expires=NULL,updated_at=?3 WHERE tenant_id=?1", params: [tenantId, chatId, nowIso()] },
    auditStmt(tenantId, "owner", "telegram.owner_bound", tenantId, {}),
  ]);
  return true;
}
export async function getOwnerChannels(db: Db, tenantId: string) {
  return (await one<{ email: number; telegram: number; telegram_chat_id: string | null }>(db, "SELECT email,telegram,telegram_chat_id FROM owner_channels WHERE tenant_id=?1", [tenantId]).catch(() => null)) ?? { email: 1, telegram: 0, telegram_chat_id: null };
}
export async function setOwnerChannels(db: Db, tenantId: string, email: boolean, telegram: boolean) {
  await db.run("INSERT INTO owner_channels(tenant_id,email,telegram,updated_at) VALUES (?1,?2,?3,?4) ON CONFLICT(tenant_id) DO UPDATE SET email=?2,telegram=?3,updated_at=?4", [tenantId, email ? 1 : 0, telegram ? 1 : 0, nowIso()]);
}
