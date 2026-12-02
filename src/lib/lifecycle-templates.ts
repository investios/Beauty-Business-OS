import type { Loc } from "./i18n";
import { ASSISTANT, pickVariant } from "./voice";

export type MsgKind = "booking_confirmation" | "reminder_24h" | "reminder_2d" | "reminder_morning" | "reminder_1h" | "followup" | "rebook" | "review_request" | "referral_invite";
export const KIND_LABEL: Record<MsgKind, string> = {
  booking_confirmation: "Подтверждение записи", reminder_24h: "Напоминание вечером накануне", reminder_2d: "Напоминание за 2 дня", reminder_morning: "Напоминание утром в день визита", reminder_1h: "Напоминание за час", followup: "Как прошёл визит", review_request: "Просьба об отзыве", referral_invite: "Личная ссылка для друзей", rebook: "Приглашение на повторный визит",
};
/** Служебные сообщения нужны для самой записи; рекламные требуют отдельного согласия на маркетинг */
export const IS_MARKETING: Record<MsgKind, boolean> = { booking_confirmation: false, reminder_24h: false, reminder_2d: false, reminder_morning: false, reminder_1h: false, followup: false, rebook: true, review_request: false, referral_invite: true };

/** Что подставляется в текст. Обязательны только первые пять полей, остальное достраивается (имя мастера, «в четверг», время суток). */
export type Vars = {
  name: string; salon: string; service: string; when: string; manageUrl: string; refUrl?: string; bookUrl?: string;
  part?: string; partLc?: string; on?: string; date?: string; time?: string;
  master?: string; master_gen?: string; master_dat?: string; master_ins?: string; assistant?: string;
};
type T = { subject: string; body: string };

/* Правила текстов (утверждены владельцем 2026-12-02): обращение на «вы», один шаг в сообщении, никаких вопросов «хотите ли вы…?»
   (утверждаем и ведём к следующему шагу), никаких цен, обещаний результата, медицинских утверждений и ложной срочности.
   У каждого сообщения два варианта; какой получит человек, решает его номер (один клиент всегда «слышит» один характер). */
const SIGN = { ru: "{assistant}, студия {master_gen}", en: "{assistant}, {master}'s studio", uk: "{assistant}, студія {master_gen}" };

const T_: Record<MsgKind, Record<Loc, T[]>> = {
  booking_confirmation: {
    ru: [
      { subject: "{name}, вы записаны к {master_dat}: {on}, {date}", body: "{part}, {name}!\n\nЗапись «{service}» закреплена за вами: {on}, {date}, в {time}. {master} уже видит её в своём расписании.\n\nЕсли захочется что-то уточнить до встречи, ответьте на это письмо или напишите мне в Telegram: я отвечу сразу, а всё личное передам {master_dat}.\n\nПеренести или отменить: {manageUrl}\n\nДо встречи,\n" + SIGN.ru },
      { subject: "Всё готово, {name}: {on}, {date}", body: "{name}, это письмо стоит сохранить, чтобы время всегда было под рукой: «{service}», {on}, {date}, в {time}.\n\nЕсли планы изменятся, поправить запись легко: нажмите кнопку ниже или просто напишите мне. Объяснения не нужны.\n\nПеренести или отменить: {manageUrl}\n\nС теплом,\n" + SIGN.ru },
    ],
    en: [
      { subject: "{name}, you're booked with {master}: {on}, {date}", body: "{part}, {name}!\n\nYour “{service}” appointment is yours: {on}, {date}, at {time}. {master} can already see it in her calendar.\n\nIf you'd like to ask anything before you come, reply to this email or message me on Telegram: I answer straight away and pass anything personal to {master}.\n\nReschedule or cancel: {manageUrl}\n\nSee you soon,\n" + SIGN.en },
      { subject: "All set, {name}: {on}, {date}", body: "{name}, keep this email so your time is always at hand: “{service}”, {on}, {date}, at {time}.\n\nIf plans change, it's easy to adjust: press the button below or simply write to me. No explanations needed.\n\nReschedule or cancel: {manageUrl}\n\nWarmly,\n" + SIGN.en },
    ],
    uk: [
      { subject: "{name}, ви записані до {master_gen}: {on}, {date}", body: "{part}, {name}!\n\nЗапис «{service}» закріплено за вами: {on}, {date}, о {time}. {master} уже бачить його у своєму розкладі.\n\nЯкщо захочеться щось уточнити до зустрічі, дайте відповідь на цей лист або напишіть мені в Telegram: я відповім одразу, а все особисте передам {master_dat}.\n\nПеренести або скасувати: {manageUrl}\n\nДо зустрічі,\n" + SIGN.uk },
      { subject: "Усе готово, {name}: {on}, {date}", body: "{name}, цей лист варто зберегти, щоб час завжди був під рукою: «{service}», {on}, {date}, о {time}.\n\nЯкщо плани зміняться, запис легко виправити: натисніть кнопку нижче або просто напишіть мені. Пояснення не потрібні.\n\nПеренести або скасувати: {manageUrl}\n\nЗ теплом,\n" + SIGN.uk },
    ],
  },
  reminder_2d: {
    ru: [
      { subject: "{name}, через два дня вы у {master_gen}", body: "{name}, через два дня вы у {master_gen}: {on}, {date}, в {time}, «{service}». Если всё в силе, отвечать не нужно, я просто напоминаю.\n\nПеренести или отменить: {manageUrl}" },
      { subject: "Небольшое напоминание: {on}, {date}", body: "Небольшое напоминание, {name}: {on}, {date}, в {time} вас ждёт {master} («{service}»). Планы прежние, значит ничего делать не нужно.\n\nПеренести или отменить: {manageUrl}" },
    ],
    en: [
      { subject: "{name}, two days until your visit", body: "{name}, in two days you're with {master}: {on}, {date}, at {time}, “{service}”. If everything stands, no reply is needed: I'm just reminding you.\n\nReschedule or cancel: {manageUrl}" },
      { subject: "A little reminder: {on}, {date}", body: "A little reminder, {name}: {on}, {date}, at {time} {master} is expecting you (“{service}”). If your plans are the same, there's nothing to do.\n\nReschedule or cancel: {manageUrl}" },
    ],
    uk: [
      { subject: "{name}, через два дні ви в {master_gen}", body: "{name}, через два дні ви в {master_gen}: {on}, {date}, о {time}, «{service}». Якщо все в силі, відповідати не треба, я просто нагадую.\n\nПеренести або скасувати: {manageUrl}" },
      { subject: "Невелике нагадування: {on}, {date}", body: "Невелике нагадування, {name}: {on}, {date}, о {time} на вас чекає {master} («{service}»). Плани незмінні, тож нічого робити не потрібно.\n\nПеренести або скасувати: {manageUrl}" },
    ],
  },
  reminder_24h: {
    ru: [
      { subject: "Завтра в {time} вы у {master_gen}", body: "{part}, {name}! Завтра в {time} вы у {master_gen}. Если есть вопрос, как подготовиться, напишите мне: отвечу по рекомендациям {master_gen}. А если планы изменились, дайте знать сегодня, тогда это время сможет занять другая девушка.\n\nПеренести или отменить: {manageUrl}" },
      { subject: "{name}, завтра в {time}", body: "{name}, завтра в {time} ваша встреча с {master_ins}, «{service}». Хорошего вечера и спокойной ночи. Если что-то изменилось, дайте знать сегодня.\n\nПеренести или отменить: {manageUrl}" },
    ],
    en: [
      { subject: "Tomorrow at {time} you're with {master}", body: "{part}, {name}! Tomorrow at {time} you're with {master}. If you'd like to know how to prepare, write to me and I'll answer from {master}'s recommendations. And if your plans have changed, let us know today so someone else can take that time.\n\nReschedule or cancel: {manageUrl}" },
      { subject: "{name}, tomorrow at {time}", body: "{name}, tomorrow at {time} you're meeting {master}: “{service}”. Have a lovely evening and a restful night. If anything has changed, let us know today.\n\nReschedule or cancel: {manageUrl}" },
    ],
    uk: [
      { subject: "Завтра о {time} ви в {master_gen}", body: "{part}, {name}! Завтра о {time} ви в {master_gen}. Якщо є питання, як підготуватися, напишіть мені: відповім за рекомендаціями {master_gen}. А якщо плани змінилися, дайте знати сьогодні, тоді цей час зможе зайняти інша дівчина.\n\nПеренести або скасувати: {manageUrl}" },
      { subject: "{name}, завтра о {time}", body: "{name}, завтра о {time} ваша зустріч з {master_ins}, «{service}». Гарного вечора і спокійної ночі. Якщо щось змінилося, дайте знати сьогодні.\n\nПеренести або скасувати: {manageUrl}" },
    ],
  },
  reminder_morning: {
    ru: [
      { subject: "Сегодня в {time} вы у {master_gen}", body: "{part}, {name}! Сегодня в {time} вы у {master_gen}. Хорошего дня и до встречи.\n\nЕсли что-то изменилось: {manageUrl}" },
      { subject: "{name}, сегодня в {time}", body: "{name}, {partLc}. Сегодня в {time} {master} вас ждёт. Если что-то пошло не по плану, напишите мне, остальное не требует действий.\n\nПеренести или отменить: {manageUrl}" },
    ],
    en: [
      { subject: "Today at {time} you're with {master}", body: "{part}, {name}! Today at {time} you're with {master}. Have a lovely day and see you soon.\n\nIf anything has changed: {manageUrl}" },
      { subject: "{name}, today at {time}", body: "{name}, {partLc}. {master} is expecting you today at {time}. If anything is off plan, write to me; nothing else needs doing.\n\nReschedule or cancel: {manageUrl}" },
    ],
    uk: [
      { subject: "Сьогодні о {time} ви в {master_gen}", body: "{part}, {name}! Сьогодні о {time} ви в {master_gen}. Гарного дня і до зустрічі.\n\nЯкщо щось змінилося: {manageUrl}" },
      { subject: "{name}, сьогодні о {time}", body: "{name}, {partLc}. Сьогодні о {time} {master} на вас чекає. Якщо щось пішло не за планом, напишіть мені, решта не потребує дій.\n\nПеренести або скасувати: {manageUrl}" },
    ],
  },
  reminder_1h: {
    ru: [
      { subject: "Через час, в {time}: вас ждёт {master}", body: "{name}, через час вы у {master_gen}, в {time}. Если задерживаетесь, напишите мне, я передам {master_dat}.\n\nПеренести или отменить: {manageUrl}" },
      { subject: "Скоро встреча, {name}", body: "Скоро встреча, {name}: в {time} {master} ждёт вас. Если вы в пути и чуть опаздываете, просто напишите мне.\n\nПеренести или отменить: {manageUrl}" },
    ],
    en: [
      { subject: "In an hour, at {time}: {master} is expecting you", body: "{name}, in an hour you're with {master}, at {time}. If you're running late, write to me and I'll let {master} know.\n\nReschedule or cancel: {manageUrl}" },
      { subject: "See you soon, {name}", body: "See you soon, {name}: {master} is expecting you at {time}. If you're on your way and a little late, simply write to me.\n\nReschedule or cancel: {manageUrl}" },
    ],
    uk: [
      { subject: "Через годину, о {time}: на вас чекає {master}", body: "{name}, через годину ви в {master_gen}, о {time}. Якщо затримуєтесь, напишіть мені, я передам {master_dat}.\n\nПеренести або скасувати: {manageUrl}" },
      { subject: "Скоро зустріч, {name}", body: "Скоро зустріч, {name}: о {time} {master} чекає на вас. Якщо ви в дорозі й трохи запізнюєтесь, просто напишіть мені.\n\nПеренести або скасувати: {manageUrl}" },
    ],
  },
  followup: {
    ru: [
      { subject: "{name}, как вы после визита?", body: "{name}, как вы себя чувствуете после визита к {master_dat}? Мне важно это знать, а {master_dat} тем более. Выберите кнопку или ответьте цифрой:\n1 — всё отлично\n2 — есть вопрос по уходу\n3 — что-то беспокоит\n\nНа любой ответ я отвечу по существу." },
      { subject: "Как ощущения после «{service}»?", body: "{name}, вы уже дома? Хочу узнать, как ощущения после «{service}». Выберите кнопку или ответьте цифрой: 1 — всё отлично; 2 — есть вопрос по уходу; 3 — что-то беспокоит." },
    ],
    en: [
      { subject: "{name}, how are you feeling after your visit?", body: "{name}, how are you feeling after your visit with {master}? It matters to me, and even more to {master}. Choose a button or reply with a number:\n1 — all great\n2 — I have a care question\n3 — something is bothering me\n\nWhatever you choose, I'll answer properly." },
      { subject: "How does it feel after “{service}”?", body: "{name}, are you home already? I'd like to know how things feel after “{service}”. Choose a button or reply with a number: 1 — all great; 2 — I have a care question; 3 — something is bothering me." },
    ],
    uk: [
      { subject: "{name}, як ви після візиту?", body: "{name}, як ви почуваєтесь після візиту до {master_gen}? Мені важливо це знати, а {master_dat} тим більше. Оберіть кнопку або дайте відповідь цифрою:\n1 — усе чудово\n2 — є питання щодо догляду\n3 — щось турбує\n\nНа будь-яку відповідь я відповім по суті." },
      { subject: "Які відчуття після «{service}»?", body: "{name}, ви вже вдома? Хочу дізнатися, які відчуття після «{service}». Оберіть кнопку або дайте відповідь цифрою: 1 — усе чудово; 2 — є питання щодо догляду; 3 — щось турбує." },
    ],
  },
  review_request: {
    ru: [
      { subject: "{name}, одна минута для {master_gen}", body: "{name}, спасибо, что доверили свои волосы {master_dat}. Оцените визит от 1 до 5 и добавьте пару слов: для {master_gen} это ценнее любой рекламы, а другим девушкам помогает решиться. Если что-то было не так, скажите прямо: {master} прочтёт лично.\n\nОтветьте цифрой от 1 до 5." },
      { subject: "Как прошёл визит, {name}?", body: "{name}, одна минута для {master_gen}: оценка от 1 до 5 и пара слов о визите помогают ей учиться, а другим девушкам понять, чего ждать. Если что-то пошло не так, пишите прямо: {master} прочтёт это лично.\n\nОтветьте цифрой от 1 до 5." },
    ],
    en: [
      { subject: "{name}, one minute for {master}", body: "{name}, thank you for trusting {master} with your hair. Rate your visit from 1 to 5 and add a few words: it means more to {master} than any advertising, and helps other women decide. If anything wasn't right, say so plainly: {master} will read it personally.\n\nReply with a number from 1 to 5." },
      { subject: "How was your visit, {name}?", body: "{name}, one minute for {master}: a rating from 1 to 5 and a few words about your visit help her learn, and help other women know what to expect. If something went wrong, write plainly: {master} will read it personally.\n\nReply with a number from 1 to 5." },
    ],
    uk: [
      { subject: "{name}, одна хвилина для {master_gen}", body: "{name}, дякую, що довірили своє волосся {master_dat}. Оцініть візит від 1 до 5 і додайте кілька слів: для {master_gen} це цінніше за будь-яку рекламу, а іншим дівчатам допомагає наважитися. Якщо щось було не так, скажіть прямо: {master} прочитає особисто.\n\nДайте відповідь цифрою від 1 до 5." },
      { subject: "Як минув візит, {name}?", body: "{name}, одна хвилина для {master_gen}: оцінка від 1 до 5 і кілька слів про візит допомагають їй вчитися, а іншим дівчатам зрозуміти, чого чекати. Якщо щось пішло не так, пишіть прямо: {master} прочитає це особисто.\n\nДайте відповідь цифрою від 1 до 5." },
    ],
  },
  rebook: {
    ru: [
      { subject: "{name}, как ваши волосы?", body: "{name}, с вашего визита к {master_dat} прошло несколько недель. Когда захочется свериться или освежить образ, время можно выбрать здесь.\n\nВыбрать время: {bookUrl}\n\nЕсли такие письма не нужны, напишите «стоп»." },
      { subject: "{master} и я вспоминаем вас, {name}", body: "{name}, вы были у нас несколько недель назад. Когда придёт время проверить, как всё держится, или обновить образ, подберём удобный час.\n\nВыбрать время: {bookUrl}\n\nБез спешки: ссылка просто будет ждать. Чтобы не получать такие письма, напишите «стоп»." },
    ],
    en: [
      { subject: "{name}, how is your hair?", body: "{name}, a few weeks have passed since your visit with {master}. When you'd like to check in or refresh your look, you can pick a time here.\n\nChoose a time: {bookUrl}\n\nIf you'd rather not get these emails, write “stop”." },
      { subject: "{master} and I were thinking of you, {name}", body: "{name}, you visited us a few weeks ago. When it's time to check how everything is holding up, or to update your look, we'll find a convenient hour.\n\nChoose a time: {bookUrl}\n\nNo rush: the link will simply wait. To stop these emails, write “stop”." },
    ],
    uk: [
      { subject: "{name}, як ваше волосся?", body: "{name}, з вашого візиту до {master_gen} минуло кілька тижнів. Коли захочеться звіритися або освіжити образ, час можна обрати тут.\n\nОбрати час: {bookUrl}\n\nЯкщо такі листи не потрібні, напишіть «стоп»." },
      { subject: "{master} і я згадуємо вас, {name}", body: "{name}, ви були в нас кілька тижнів тому. Коли настане час перевірити, як усе тримається, або оновити образ, підберемо зручну годину.\n\nОбрати час: {bookUrl}\n\nБез поспіху: посилання просто чекатиме. Щоб не отримувати такі листи, напишіть «стоп»." },
    ],
  },
  referral_invite: {
    ru: [
      { subject: "Ваша личная ссылка для подруг, {name}", body: "{name}, поделитесь {master_ins} с подругой: вот ваша личная ссылка.\n\nМоя ссылка для друзей: {refUrl}\n\nКогда подруга придёт по ней на первый визит, бонус получите вы обе; размер подскажет {master}. Никаких обязательств: ссылка просто лежит у вас, пока пригодится.\n\nЧтобы не получать такие письма, напишите «стоп»." },
      { subject: "Поделитесь {master_ins}, {name}", body: "{name}, если рядом есть подруга, которая давно присматривалась к новому образу, отправьте ей вашу личную ссылку. После её первого визита бонус получите вы обе, а какой именно, подскажет {master}.\n\nМоя ссылка для друзей: {refUrl}\n\nЧтобы не получать такие письма, напишите «стоп»." },
    ],
    en: [
      { subject: "Your personal link for friends, {name}", body: "{name}, share {master} with a friend: here is your personal link.\n\nMy link for friends: {refUrl}\n\nWhen your friend comes for a first visit through it, you both receive a bonus; {master} will tell you the amount. No obligation: the link just stays with you until it's useful.\n\nTo stop these emails, write “stop”." },
      { subject: "Share {master}, {name}", body: "{name}, if a friend of yours has been eyeing a new look for a while, send her your personal link. After her first visit you both receive a bonus, and {master} will tell you what it is.\n\nMy link for friends: {refUrl}\n\nTo stop these emails, write “stop”." },
    ],
    uk: [
      { subject: "Ваше особисте посилання для подруг, {name}", body: "{name}, поділіться {master_ins} з подругою: ось ваше особисте посилання.\n\nМоє посилання для друзів: {refUrl}\n\nКоли подруга прийде за ним на перший візит, бонус отримаєте ви обидві; розмір підкаже {master}. Жодних зобов'язань: посилання просто лежить у вас, доки знадобиться.\n\nЩоб не отримувати такі листи, напишіть «стоп»." },
      { subject: "Поділіться {master_ins}, {name}", body: "{name}, якщо поруч є подруга, яка давно придивлялася до нового образу, надішліть їй ваше особисте посилання. Після її першого візиту бонус отримаєте ви обидві, а який саме, підкаже {master}.\n\nМоє посилання для друзів: {refUrl}\n\nЩоб не отримувати такі листи, напишіть «стоп»." },
    ],
  },
};
export const PREVIEW_LINK = "[ссылка для управления записью]";

const GENERIC: Record<Loc, Record<string, string>> = {
  ru: { master: "мастер", master_gen: "мастера", master_dat: "мастеру", master_ins: "мастером", part: "Здравствуйте", partLc: "здравствуйте", on: "", time: "", date: "" },
  en: { master: "your specialist", master_gen: "your specialist", master_dat: "your specialist", master_ins: "your specialist", part: "Hello", partLc: "hello", on: "", time: "", date: "" },
  uk: { master: "майстер", master_gen: "майстра", master_dat: "майстру", master_ins: "майстром", part: "Вітаю", partLc: "вітаю", on: "", time: "", date: "" },
};

/** seed: любая строка, постоянная для клиента (его номер). Без seed берётся первый вариант (для предпросмотра и тестов). */
export function render(kind: MsgKind, loc: string, v: Vars, seed = ""): T {
  const l: Loc = loc === "ru" || loc === "uk" ? loc : "en";
  const vars: Record<string, string> = { ...GENERIC[l], assistant: ASSISTANT[l], date: v.when, bookUrl: v.manageUrl };
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") vars[k] = val;
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
  const variants = T_[kind][l];
  const t = seed ? pickVariant(variants, seed + kind) : variants[0];
  return { subject: fill(t.subject), body: fill(t.body) };
}
