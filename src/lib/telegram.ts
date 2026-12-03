import { extractLinks } from "./links";
import { audit, auditStmt, nowIso, one, uuid, type Db } from "./db";
import { MockTransport, type MessageTransport, type OutMessage, type TransportResult } from "./transport";
import { handleMessage, handoff, startConversation, type AiReply, type Locale } from "./ai";
import { CANCEL_RE, RESCHEDULE_RE, chooseSlot, confirmAction, declineAction, parseManageRef } from "./ai-actions";
import { BookingError, createBooking, normContact } from "./booking";
import { captureReviewByClient, parseRating } from "./review-reply";
import { suppress } from "./suppression";
import { SITE_URL } from "./seo";
import { greeting, pickVariant } from "./voice";
import { getProfile, profileVars } from "./tenant-profile";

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
    const ex = extractLinks(m.body), text = m.subject && m.kind === "owner_alert" ? `${m.subject}\n\n${ex.text}` : ex.text; // у клиента в Telegram тема не нужна: сообщение начинается с текста
    const rows: { text: string; url?: string; callback_data?: string }[][] = ex.links.map((l) => [{ text: l.label, url: l.url }]);
    if (m.buttons?.length) rows.push(m.buttons.map((b) => ({ text: b.label, callback_data: b.data })));
    const r = await this.call("sendMessage", { chat_id: m.to, text: clip(text), disable_web_page_preview: true, ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}) });
    if (r.ok) return { status: "sent", transport: this.name, providerId: String(r.result?.message_id ?? "") };
    if (r.error_code === 403) await this.db.run("UPDATE channel_identities SET blocked=1,updated_at=?3 WHERE tenant_id=?1 AND channel='telegram' AND external_id=?2", [m.tenantId, m.to, nowIso()]);
    return { status: "failed", transport: this.name, error: r.error_code === 403 ? "blocked_by_user" : r.error_code === 429 ? "telegram_429" : (r.error_code && r.error_code >= 500) ? `telegram_${r.error_code}` : (r.description ?? "telegram_error") };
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
  start: [
    { ru: "{part}! Я Алиса, цифровой администратор студии {master_gen} в Дублине. Подберу время и отвечу на вопросы о наращивании и уходе за волосами. С чего начнём: выберем день или сначала расскажете, чего вам хочется?", en: "{part}! I'm Alice, the digital administrator of {master}'s studio in Dublin. I'll find you a time and answer questions about hair extensions and hair care. Where shall we start: pick a day, or tell me first what you have in mind?", uk: "{part}! Я Аліса, цифровий адміністратор студії {master_gen} у Дубліні. Підберу час і відповім на питання про нарощування та догляд за волоссям. З чого почнемо: оберемо день чи спершу розкажете, чого вам хочеться?" },
    { ru: "{part}. Меня зовут Алиса, я веду записи в студии {master_gen} и знаю её расписание лучше всех. Можно сразу выбрать удобное время, а можно сначала спросить о чём угодно: это ни к чему не обязывает.", en: "{part}. My name is Alice, I look after bookings at {master}'s studio and know her calendar better than anyone. You can pick a time right away, or ask me anything first: it commits you to nothing.", uk: "{part}. Мене звати Аліса, я веду записи в студії {master_gen} і знаю її розклад краще за всіх. Можна одразу обрати зручний час, а можна спершу запитати про що завгодно: це ні до чого не зобов'язує." },
  ],
  startAgain: [
    { ru: "{name}, рада вас видеть снова! {master} тоже порадуется. Выберем время или начнём с вопроса?", en: "{name}, lovely to see you again! {master} will be glad too. Shall we pick a time, or start with a question?", uk: "{name}, рада вас бачити знову! {master} теж зрадіє. Оберемо час чи почнемо з питання?" },
    { ru: "С возвращением, {name}. Выбирайте: запишу на удобное время или отвечу на вопрос.", en: "Welcome back, {name}. Your choice: I'll book you a convenient time, or answer a question.", uk: "З поверненням, {name}. Обирайте: запишу на зручний час або відповім на питання." },
  ],
  book: { ru: "Выбрать время", en: "Pick a time", uk: "Обрати час" },
  askBtn: { ru: "Задать вопрос", en: "Ask a question", uk: "Задати питання" },
  askQuestion: { ru: "Пишите, я слушаю. Отвечу по тому, что утвердила {master}, а всё личное передам ей лично.", en: "Go ahead, I'm listening. I'll answer from what {master} has approved, and pass anything personal to her directly.", uk: "Пишіть, я слухаю. Відповім за тим, що затвердила {master}, а все особисте передам їй особисто." },
  bookText: { ru: "Хочу записаться на консультацию", en: "I want to book a consultation", uk: "Хочу записатися на консультацію" },
  askName: { ru: "Как мне вас называть? Напишите имя так, как вам приятно: {master} будет встречать вас именно им.", en: "What shall I call you? Write your name the way you like it: {master} will greet you by it.", uk: "Як мені вас називати? Напишіть ім'я так, як вам приємно: {master} зустрічатиме вас саме ним." },
  askEmail: { ru: "Могу продублировать подтверждение на почту: письмо потом легко найти, когда нужно вспомнить время. Напишите адрес или нажмите «Только в Telegram».", en: "I can send the confirmation to your email too: it's easy to find later when you need the time. Type the address or tap “Telegram only”.", uk: "Можу продублювати підтвердження на пошту: лист потім легко знайти, коли треба згадати час. Напишіть адресу або натисніть «Лише в Telegram»." },
  badEmail: { ru: "Кажется, в адресе что-то потерялось: он должен выглядеть как name@mail.com. Напишите ещё раз или оставьте только Telegram.", en: "Something seems to have slipped out of the address: it should look like name@mail.com. Type it again or stay with Telegram only.", uk: "Здається, в адресі щось загубилося: він має виглядати як name@mail.com. Напишіть ще раз або залиште лише Telegram." },
  skip: { ru: "Только в Telegram", en: "Telegram only", uk: "Лише в Telegram" },
  consent: { ru: "Один формальный шаг, и я вас запишу. Нужно ваше согласие хранить имя и контакт: только для записи и напоминаний, больше ни для чего.", en: "One formal step and I'll book you in. I need your consent to keep your name and contact: only for the booking and reminders, nothing else.", uk: "Один формальний крок, і я вас запишу. Потрібна ваша згода зберігати ім'я та контакт: лише для запису й нагадувань, більше ні для чого." },
  consentMore: { ru: "Что именно храним", en: "What exactly we keep", uk: "Що саме зберігаємо" },
  consentYes: { ru: "Согласен(на)", en: "I agree", uk: "Погоджуюсь" },
  consentNo: { ru: "Не сейчас", en: "Not now", uk: "Не зараз" },
  consentDeclined: { ru: "Без этого записать вас я не смогу, но вопросы можно задавать и так. Решите иначе: напишите «записаться», и продолжим с того же места.", en: "Without it I can't book you in, but you can still ask me anything. If you decide otherwise, write “book” and we'll continue from the same place.", uk: "Без цього записати вас я не зможу, але питання можна ставити й так. Вирішите інакше: напишіть «записатися», і продовжимо з того ж місця." },
  askMarketing: { ru: "И последнее. Иногда у {master_gen} бывает повод написать вам лично: напомнить освежить образ или передать ссылку для подруг, с бонусом для вас обеих. Выберите, как вам удобнее; остановить можно в любой момент командой /stop.", en: "And the last thing. Now and then {master} has a reason to write to you personally: a reminder to refresh your look, or a link for friends with a bonus for you both. Choose what suits you; you can stop at any time with /stop.", uk: "І останнє. Іноді в {master_gen} буває привід написати вам особисто: нагадати освіжити образ або передати посилання для подруг із бонусом для вас обох. Оберіть, як вам зручніше; зупинити можна будь-коли командою /stop." },
  mktYes: { ru: "Присылайте изредка", en: "Now and then is fine", uk: "Надсилайте зрідка" },
  mktNo: { ru: "Только по записи", en: "Booking messages only", uk: "Лише щодо запису" },
  confirmReturning: { ru: "Проверим: {when}. Если всё верно, нажмите кнопку, и я записываю.", en: "Let's check: {when}. If that's right, tap the button and I'll book it.", uk: "Перевіримо: {when}. Якщо все вірно, натисніть кнопку, і я записую." },
  yes: { ru: "Да, записать", en: "Yes, book it", uk: "Так, записати" },
  no: { ru: "Не нужно", en: "Never mind", uk: "Не потрібно" },
  booked: [
    { ru: "Готово, {name}: вы у {master_gen} {when}. {master} уже видит эту запись. Если планы дрогнут, напишите мне «перенести» или «отменить», без объяснений и неловкости.", en: "Done, {name}: you're with {master} {when}. {master} can already see this booking. If plans wobble, write “reschedule” or “cancel”: no explanations, no awkwardness.", uk: "Готово, {name}: ви в {master_gen} {when}. {master} уже бачить цей запис. Якщо плани здригнуться, напишіть «перенести» або «скасувати», без пояснень і ніяковості." },
    { ru: "{name}, вы записаны: {when}. За день до встречи я напомню, чтобы вам не пришлось держать это в голове. Нужно что-то изменить, просто напишите мне.", en: "{name}, you're booked: {when}. I'll remind you the day before, so you don't have to keep it in your head. Need to change anything, just write to me.", uk: "{name}, ви записані: {when}. За день до зустрічі я нагадаю, щоб вам не довелося тримати це в голові. Потрібно щось змінити, просто напишіть мені." },
  ],
  bookedMail: { ru: " Подтверждение отправила и на почту.", en: " I've sent the confirmation to your email too.", uk: " Підтвердження надіслала і на пошту." },
  taken: { ru: "Это время только что заняли, пока вы выбирали. Выберем другое: свободные окна рядом покажу сейчас.", en: "That time was taken just now while you were choosing. Let's pick another: I'll show the free slots nearby.", uk: "Цей час щойно зайняли, поки ви обирали. Оберемо інший: вільні вікна поруч покажу зараз." },
  taken2: { ru: "Показать свободное", en: "Show free times", uk: "Показати вільне" },
  fail: { ru: "Не получилось записать, и это точно не ваша вина. Попробуйте ещё раз через минуту; если снова не выйдет, напишите мне «передайте {master_dat}», и {master} свяжется с вами лично.", en: "I couldn't book that, and it's certainly not your fault. Try again in a minute; if it still fails, write “pass this to {master}” and {master} will contact you personally.", uk: "Не вдалося записати, і це точно не ваша вина. Спробуйте ще раз за хвилину; якщо знову не вийде, напишіть мені «передайте {master_dat}», і {master} зв'яжеться з вами особисто." },
  confirm: { ru: "Подтвердить", en: "Confirm", uk: "Підтвердити" },
  dismiss: { ru: "Не нужно", en: "Never mind", uk: "Не потрібно" },
  dismissed: { ru: "Хорошо, ничего не меняю. Я рядом.", en: "All right, nothing changes. I'm here.", uk: "Добре, нічого не змінюю. Я поруч." },
  rvHigh: { ru: "Спасибо, {name}! Передала {master_dat}: такие слова очень греют.", en: "Thank you, {name}! I've passed it to {master}: words like these mean a lot.", uk: "Дякую, {name}! Передала {master_dat}: такі слова дуже гріють." },
  rvLow: { ru: "Спасибо, {name}, что сказали честно. {master} прочтёт это лично и, если вы захотите, свяжется с вами.", en: "Thank you, {name}, for saying it honestly. {master} will read this personally and, if you wish, will get in touch.", uk: "Дякую, {name}, що сказали чесно. {master} прочитає це особисто і, якщо ви захочете, зв'яжеться з вами." },
  fu1: { ru: "Как приятно слышать, {name}! Передала {master_dat}: {master} порадуется. Появится вопрос по уходу, пишите в любое время.", en: "So good to hear, {name}! I've passed it to {master}; {master} will be glad. If a care question comes up, write any time.", uk: "Як приємно чути, {name}! Передала {master_dat}: {master} зрадіє. З'явиться питання щодо догляду, пишіть будь-коли." },
  fu2: { ru: "Хорошо, что спросили, так и нужно. Напишите, что именно интересует: отвечу по рекомендациям {master_gen}, а если нужен личный совет, передам ей.", en: "Good that you asked. Tell me what exactly you'd like to know: I'll answer from {master}'s recommendations, and if you need personal advice, I'll pass it to her.", uk: "Добре, що запитали, так і треба. Напишіть, що саме цікавить: відповім за рекомендаціями {master_gen}, а якщо потрібна особиста порада, передам їй." },
  fu3: { ru: "Спасибо, что сказали. Расскажите, что именно беспокоит и с какого момента. Я уже передала ваше сообщение {master_dat}. Если есть боль, сильное натяжение или воспаление, свяжитесь с {master_ins} сразу, а при сильных симптомах покажитесь врачу.", en: "Thank you for telling me. Describe what exactly is bothering you and since when. I've already passed your message to {master}. If there is pain, strong pulling or inflammation, contact {master} straight away, and see a doctor for severe symptoms.", uk: "Дякую, що сказали. Розкажіть, що саме турбує і з якого моменту. Я вже передала ваше повідомлення {master_dat}. Якщо є біль, сильне натягнення чи запалення, зв'яжіться з {master_ins} одразу, а за сильних симптомів зверніться до лікаря." },
  stopped: { ru: "Договорились: приглашений больше не будет. Напоминания о ваших визитах всё равно буду присылать, чтобы вы ничего не пропустили.", en: "Agreed: no more invitations. I'll still send reminders about your visits so you miss nothing.", uk: "Домовилися: запрошень більше не буде. Нагадування про ваші візити все одно надсилатиму, щоб ви нічого не пропустили." },
  masterOk: { ru: "Готово: уведомления о записях и ответах клиентов теперь приходят сюда.", en: "Done: notifications about bookings and client replies now arrive here.", uk: "Готово: сповіщення про записи та відповіді клієнтів тепер надходять сюди." },
  masterBad: { ru: "Код не подошёл или устарел. Получите новый в разделе «Настройки» CRM.", en: "The code is wrong or expired. Get a new one in the CRM Settings.", uk: "Код не підійшов або застарів. Отримайте новий у розділі «Налаштування» CRM." },
  textOnly: { ru: "Голос и картинки мне пока недоступны, я читаю только текст. Напишите словами, и я отвечу.", en: "Voice and pictures aren't available to me yet, I only read text. Write it in words and I'll reply.", uk: "Голос і картинки мені поки недоступні, я читаю лише текст. Напишіть словами, і я відповім." },
} as Record<string, L3 | L3[]>;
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

type Btn = { text: string; data: string; url?: string };
const kb = (rowsB: Btn[][]) => ({ inline_keyboard: rowsB.map((r) => r.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) });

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
  const pv = profileVars(await getProfile(db, tenantId), l), gr = greeting(now.getTime(), l);
  /** Текст бота: вариант выбирается по чату (один человек слышит один «характер»), подстановки: имя, мастер, время суток */
  const tx = (k: string, extra: Record<string, string> = {}) => {
    const v = T[k] as L3 | L3[];
    const t = (Array.isArray(v) ? pickVariant(v, chatId + k) : v)[l];
    return fill(t, { part: gr.part, name: idn.state.profile?.name ?? String(from.first_name ?? "").slice(0, 40), master: pv.master, master_gen: pv.master_gen, master_dat: pv.master_dat, master_ins: pv.master_ins, ...extra });
  };
  const say = async (text: string, buttons?: Btn[][]) => { const r = await call("sendMessage", { chat_id: chatId, text: clip(text), disable_web_page_preview: true, ...(buttons ? { reply_markup: kb(buttons) } : {}) }); if (r.error_code === 403) await db.run("UPDATE channel_identities SET blocked=1 WHERE id=?1", [idn.id]); };
  const done = async (result: string) => { await save(db, idn); return result; };

  let quietIntro = false;
  const ensureConversation = async () => {
    if (!idn.conversation_id) {
      const c = await startConversation(db, { tenantId, locale: l, channel: "telegram", source: { channel: "telegram" } });
      idn.conversation_id = c.conversationId;
      if (!quietIntro) await say(c.message); // по /start знакомство уже сказано приветствием бота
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
    if (r.pending) buttons.push([{ text: tx("confirm"), data: `c:${r.pending.id}` }, { text: tx("dismiss"), data: `d:${r.pending.id}` }]);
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
    if (p) { f.name = p.name; f.contact = p.contact; f.marketing = p.marketing; f.step = "confirm"; await say(tx("confirmReturning", { when: label }), [[{ text: tx("yes"), data: "ok:y" }, { text: tx("no"), data: "ok:n" }]]); return; }
    await say(tx("askName"), from.first_name ? [[{ text: String(from.first_name).slice(0, 40), data: "n:u" }]] : undefined);
  };
  const book = async (f: Flow) => {
    idn.state.flow = null;
    try {
      // R0-02: введённый контакт ничего не доказывает. Если такой клиент уже есть и принадлежит не этому чату, историю ему не открываем.
      const prior = await one<{ id: string }>(db, "SELECT id FROM clients WHERE tenant_id=?1 AND contact_norm=?2", [tenantId, normContact(f.contact!)]);
      const foreign = !!prior && prior.id !== idn.client_id;
      const r = await createBooking(db, { tenantId, serviceId: f.serviceId, startsAtUtc: f.startUtc, client: { name: f.name!, contact: f.contact!, locale: l }, idempotencyKey: `tg:${chatId}:${f.startUtc}`, consentService: true, consentMarketing: !!f.marketing, source: { channel: "telegram", ...(foreign ? { identity: "unverified" } : {}) }, trustedChannel: true, now });
      const a = await one<{ client_id: string }>(db, "SELECT client_id FROM appointments WHERE id=?1", [r.appointmentId]);
      if (foreign) await audit(db, tenantId, "guest", "identity.unverified_contact", r.appointmentId).catch(() => {});
      else idn.client_id = a?.client_id ?? idn.client_id;
      idn.state.profile = { name: f.name!, contact: f.contact!, marketing: !!f.marketing };
      if (idn.conversation_id && idn.client_id) await db.run("UPDATE conversations SET client_id=?2 WHERE id=?1 AND client_id IS NULL", [idn.conversation_id, idn.client_id]).catch(() => {});
      await say(tx("booked", { when: f.label, name: f.name! }) + (f.contact!.includes("@") ? tx("bookedMail") : ""));
    } catch (e) {
      if (e instanceof BookingError && (e.code === "slot_taken" || e.code === "slot_unavailable")) await say(tx("taken"), [[{ text: tx("taken2"), data: "b:book" }]]);
      else { console.error("telegram booking error", e instanceof Error ? e.message : e); await say(tx("fail")); }
    }
  };
  const nextAfterContact = async (f: Flow) => { f.step = "consent"; await say(tx("consent"), [[{ text: tx("consentMore"), data: "k:u", url: `${SITE_URL}/${l}/privacy` }], [{ text: tx("consentYes"), data: "k:y" }, { text: tx("consentNo"), data: "k:n" }]]); };

  /* --- нажатия кнопок --- */
  if (cb) {
    await call("answerCallbackQuery", { callback_query_id: cb.id });
    const d = String(cb.data ?? ""), f = idn.state.flow;
    if (d === "b:book") { await ask(tx("bookText")); return done("book"); }
    if (d === "q:ask") { await say(tx("askQuestion")); return done("ask_hint"); }
    const fu = d.match(/^f:([123])$/), rv = d.match(/^r:([1-5])$/);
    if (fu && idn.client_id) {
      await say(tx(`fu${fu[1]}`));
      if (fu[1] === "3") { const convId = await ensureConversation(); await handoff(db, tenantId, convId, "medical", "Клиент отметил «что-то беспокоит» после визита"); }
      return done("followup_reply");
    }
    if (rv && idn.client_id) {
      const out = await captureReviewByClient(db, tenantId, idn.client_id, rv[1]);
      if (out === "review_saved") await say(tx(Number(rv[1]) >= 4 ? "rvHigh" : "rvLow"));
      return done(out);
    }
    const om = d.match(/^o:(\d+)$/);
    if (om) {
      const o = idn.state.opts?.[Number(om[1])];
      if (!o) { await say(tx("taken"), [[{ text: tx("taken2"), data: "b:book" }]]); return done("stale"); }
      const label = cb.message?.reply_markup?.inline_keyboard?.flat().find((b: any) => b.callback_data === d)?.text ?? o.startUtc;
      if (o.actionId) {
        const out = await chooseSlot(db, { tenantId, conversationId: idn.conversation_id!, actionId: o.actionId, startUtc: o.startUtc, locale: l, now });
        await say(out.message, out.pending ? [[{ text: tx("confirm"), data: `c:${out.pending.id}` }, { text: tx("dismiss"), data: `d:${out.pending.id}` }]] : undefined);
      } else await startFlow(o, label);
      return done("slot");
    }
    const cm = d.match(/^([cd]):([0-9a-f-]{36})$/);
    if (cm && idn.conversation_id) {
      if (cm[1] === "c") await say((await confirmAction(db, { tenantId, conversationId: idn.conversation_id, actionId: cm[2], locale: l, now })).message);
      else { await declineAction(db, { tenantId, conversationId: idn.conversation_id, actionId: cm[2], locale: l }); await say(tx("dismissed")); }
      return done("action");
    }
    if (f) {
      if (d === "n:u" && f.step === "name") { f.name = String(from.first_name ?? "").slice(0, 100) || "—"; f.step = "email"; await say(tx("askEmail"), [[{ text: tx("skip"), data: "e:skip" }]]); }
      else if (d === "e:skip" && f.step === "email") { f.contact = `tg:${chatId}`; await nextAfterContact(f); }
      else if (d === "k:y" && f.step === "consent") { f.step = "marketing"; await say(tx("askMarketing"), [[{ text: tx("mktYes"), data: "m:y" }, { text: tx("mktNo"), data: "m:n" }]]); }
      else if (d === "k:n" && f.step === "consent") { idn.state.flow = null; await say(tx("consentDeclined")); }
      else if ((d === "m:y" || d === "m:n") && f.step === "marketing") { f.marketing = d === "m:y"; await book(f); }
      else if (d === "ok:y" && f.step === "confirm") await book(f);
      else if (d === "ok:n" && f.step === "confirm") { idn.state.flow = null; await say(tx("dismissed")); }
    }
    return done("callback");
  }

  /* --- текст --- */
  const text = String(upd.message?.text ?? "").trim();
  if (!text) { await say(tx("textOnly")); return done("no_text"); }
  const cmd = text.match(/^\/(\w+)(?:@\w+)?\s*(.*)$/);
  if (cmd) {
    const c = cmd[1].toLowerCase(), arg = cmd[2].trim();
    if (c === "start" && /^master_\d{6}$/.test(arg)) { // мастер нажал ссылку из CRM: привязываем его чат без кодов вручную
      const ok = await bindOwner(db, tenantId, chatId, arg.slice(7), now);
      await say(ok ? tx("masterOk") : tx("masterBad"));
      return done(ok ? "master_bound" : "master_bad");
    }
    if (c === "start") {
      idn.conversation_id = null; idn.state.flow = null;
      quietIntro = true;
      await ensureConversation();
      await say(tx(idn.state.profile ? "startAgain" : "start"), [[{ text: tx("book"), data: "b:book" }, { text: tx("askBtn"), data: "q:ask" }]]);
      return done("start");
    }
    if (c === "master") {
      const ok = await bindOwner(db, tenantId, chatId, arg, now);
      await say(ok ? tx("masterOk") : tx("masterBad"));
      return done(ok ? "master_bound" : "master_bad");
    }
    if (c === "stop") {
      if (idn.client_id) { const cl = await one<{ contact: string }>(db, "SELECT contact FROM clients WHERE id=?1", [idn.client_id]); if (cl) await suppress(db, tenantId, cl.contact, "unsubscribe"); }
      if (idn.state.profile) idn.state.profile.marketing = false;
      await say(tx("stopped"));
      return done("stop");
    }
  }
  const f = idn.state.flow;
  if (f?.step === "name") { f.name = text.slice(0, 100); f.step = "email"; await say(tx("askEmail"), [[{ text: tx("skip"), data: "e:skip" }]]); return done("flow_name"); }
  if (f?.step === "email") {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) { await say(tx("badEmail"), [[{ text: tx("skip"), data: "e:skip" }]]); return done("flow_bad_email"); }
    f.contact = text.toLowerCase(); await nextAfterContact(f); return done("flow_email");
  }
  if (idn.client_id && (await captureReviewByClient(db, tenantId, idn.client_id, text)) === "review_saved") { await say(tx((parseRating(text)?.rating ?? 5) >= 4 ? "rvHigh" : "rvLow")); return done("review_saved"); }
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
