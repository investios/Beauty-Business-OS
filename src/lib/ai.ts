import { greeting } from "./voice";
import { isMasterBusy } from "./master-state";
import { getPolicies } from "./policies";
import { addToWaitlist } from "./waitlist";
import { HELLO, addAiNote, clientContext } from "./client-context";
import { toolAllowed } from "./ai-tools";
import { isVip, requestVipUrgent } from "./loyalty";
import { audit, js, nowIso, one, rows, uuid, type Db } from "./db";
import { getAvailability, listServices } from "./booking";
import { formatLocal } from "./tz";
import { hasPrefs, parseTimePrefs, slotMatches } from "./timeprefs";
import { matchArticle } from "./library";
import { CANCEL_RE, RESCHEDULE_RE, handleChangeRequest, parseManageRef, type PendingView } from "./ai-actions";
import { fillProfile, getProfile, profileVars } from "./tenant-profile";
import { aiAllowed, recordUsage } from "./ai-cost";
import { runLlm, lastLlmError, lastModel, lastUsage, buildSystemPrompt, answerIsSafe, HANDOFF_TOKEN, type ChatMsg } from "./llm";

export type Locale = "en" | "ru" | "uk";
export type Intent = "medical" | "human" | "booking" | "price" | "technique" | "extensions" | "consultation" | "preparation" | "greeting" | "contact" | "education" | "objection" | "complaint" | "ack" | "unknown";

export type AiReply = {
  message: string; locale: Locale; intent: Intent; knowledgeVersion: number | null; citations: string[];
  slots?: { startUtc: string; label: string; serviceId: string; actionId?: string }[];
  pending?: PendingView; // действие ждёт явного подтверждения клиента кнопкой
  articles?: { slug: string; title: string; href: string; draft: boolean }[];
  requiresHuman: boolean; handoffId?: string;
  toolResults: { tool: string; ok: boolean; detail?: string }[];
  // Честная маркировка: это сценарный движок на утверждённых карточках, НЕ языковая модель.
  engine: "scripted-demo" | "llm-demo";
};

/* ---------- язык ---------- */
export function detectLocale(textRaw: string, fallback: Locale): Locale {
  const text = textRaw.replace(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/g, " ").replace(/https?:\/\/\S+/g, " "); // адрес почты и ссылка не определяют язык
  if (/[іїєґІЇЄҐ]/.test(text)) return "uk";
  if (/[а-яё]/i.test(text)) {
    if (/[ыэъё]/i.test(text)) return "ru";
    if (/(?:привіт|будь[\s-]ласка|дякую|можна|скільки|вартість|вільн|волосся|що\b)/i.test(text)) return "uk";
    // Слова, одинаковые в RU и UA: не угадываем, остаёмся в языке страницы
    return fallback === "uk" ? "uk" : "ru";
  }
  if (/[a-z]{3,}/i.test(text)) return "en";
  return fallback;
}

/* ---------- намерение (простые правила; LLM-провайдер подключается вместо этого блока) ---------- */
const MEDICAL = /(рeакци|реакц|сып|аллерг|алерг|ожог|опік|кров|болит|болить|боль\b|біль|зуд|свербі|воспал|запал|инфекц|інфекц|сильно\s+(?:выпада|випада)|(?:выпада|випада)\w*\s+(?:пучками|клочьями|клоч)|внезапн|раптов|резко\s+(?:выпа|випа)|очаг|осередк|проплешин|залысин|лыс|облыс|давлен|беремен|вагітн|rash|allerg|itch|burn|bleed|infect|pain|hurts|swollen|swelling|inflam|pregnan|hair loss falling|falling out a lot|losing a lot|sudden|patchy|bald|clumps|scalp (?:condition|problem)|diagnos|діагноз|диагноз)/i;
/** Образовательные вопросы о выпадении и вреде наращивания: отвечаем кратко по статье библиотеки, без диагноза */
const EDU = /(почему\s+выпада|причин\w*\s+(?:выпад|облыс)|выпадени|выпадают|выпадает|норм\w*\s+(?:выпад|потер)|сколько\s+волос|навредит|вредно|вредит|тракц|чому\s+випада|випадіння|випадає|випадають|скільки\s+волосин|зашкодит|шкідлив|шкодить|hair\s+(?:loss|fall|shedding|thinning)|shedding|thinning|damage\s+(?:my\s+)?(?:natural\s+)?hair|traction|are\s+extensions\s+bad|extensions\s+(?:damage|harm))/i;
const HUMAN = /(живой человек|живого человека|мастер(?:у|ом)?\s+(?:напиш|позвон|передай)|поговорить с мастер|з людиною|з майстром|покличте|human|real person|speak to (?:someone|the specialist|a person)|talk to (?:someone|the specialist)|call me)/i;
const BOOKING = /(запис|записат|записаться|book|appointment|reserve|free (?:time|slot)|available|свобод|вільн|окошк|вікн|slot|час(?:ы|ік)?\b.*(?:есть|можна)|когда можно|коли можна|пятниц|п'ятниц|понедел|понеділ|вторник|вівторок|сред[ау]|середа|четверг|четвер|суббот|субот|воскрес|неділ|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i;
const PRICE = /(цен[аыу]|стоим|сколько стоит|скільки кошту|вартість|ціна|прайс|price|cost|how much|fee|rate|€|евро|euro)/i;
const TECH = /(авторск|технолог|technique|own method|signature|густот|density|рост волос|ріст волосся|growth|thicker|гуще|густіш)/i;
const EXT = /(наращ|нарощ|extension|extend|hair length|удлин)/i;
const CONSULT = /(консульт|consult)/i;
const PREP = /(подготов|підготов|prepar|before (?:the )?(?:visit|appointment))/i;
const GREET = /^\s*(привет|здравств|добрый|привіт|вітаю|добрий|hello|hi|hey|good (?:morning|afternoon|evening))\b/i;
const COMPLAINT = /(не понравил|не устраива|плохо держ|держится плох|отвалива|выпал[аи]?\s+капсул|испортил|жалоб|недоволь|разочаров|претензи|disappoint|complain|unhappy|not happy|bad result|ruined|не сподобал|скарг|незадоволен)/i;
const OBJECTION = /(дорог|не по карман|подума|сомнева|не уверен|дешевле|боюсь|страшно|expensive|too much|think about it|cheaper|afraid|worried|not sure|дешевш|боюся|не впевнен)/i;
const ACK = /^\s*(ок|окей|okay|ok|спасибо|благодарю|понятно|ясно|thanks|thank you|thx|дякую|зрозуміло)\W*$/i;
const CONTACT_RE = /([^\s@]+@[^\s@]+\.[^\s@]{2,})|(\+?\d[\d\s()-]{7,18}\d)/;

export function classify(text: string): Intent[] {
  const out: Intent[] = [];
  if (MEDICAL.test(text)) return ["medical"];            // безопасность выше всего
  if (HUMAN.test(text)) return ["human"];
  if (COMPLAINT.test(text)) return ["complaint"];          // недовольство: никаких продаж
  if (ACK.test(text)) return ["ack"];
  if (OBJECTION.test(text)) out.push("objection");
  if (EDU.test(text)) out.push("education");
  if (PRICE.test(text)) out.push("price");
  if (BOOKING.test(text)) out.push("booking");
  if (TECH.test(text)) out.push("technique");
  if (EXT.test(text)) out.push("extensions");
  if (CONSULT.test(text) && !out.includes("booking")) out.push("consultation");
  if (PREP.test(text)) out.push("preparation");
  if (!out.length && GREET.test(text)) out.push("greeting");
  if (!out.length && CONTACT_RE.test(text)) out.push("contact");
  return out.length ? out : ["unknown"];
}


/* ---------- тексты интерфейса диалога (не факты о мастере) ---------- */
const T = {
  disclosure: {
    en: "{part}! I'm Alice, the digital administrator of {master}'s studio. I'm an AI assistant: I answer from the knowledge {master} has approved, show real free times and book you in, and I pass anything personal or complex to {master}. I'm not a doctor and I don't diagnose. Where shall we start?",
    ru: "{part}! Я Алиса, цифровой администратор студии {master_gen}. Я ИИ-ассистент: отвечаю по знаниям, которые утвердила {master}, показываю реальное свободное время и записываю, а всё личное и сложное передаю {master_dat}. Я не врач и диагнозов не ставлю. С чего начнём?",
    uk: "{part}! Я Аліса, цифровий адміністратор студії {master_gen}. Я ШІ-асистент: відповідаю за знаннями, які затвердила {master}, показую реальний вільний час і записую, а все особисте та складне передаю {master_dat}. Я не лікар і діагнозів не ставлю. З чого почнемо?",
  },
  complaint: {
    en: "I'm sorry the result isn't what you expected, and thank you for telling us. I've passed this to the specialist so it gets looked at personally. Please tell me when the procedure was done and what exactly is wrong, and leave a phone number or email so they can reach you.",
    ru: "Мне жаль, что результат не оправдал ожиданий, и спасибо, что написали. Я передала это мастеру, чтобы разобрались лично. Расскажите, когда была процедура и что именно не так, и оставьте телефон или почту, чтобы с вами связались.",
    uk: "Мені шкода, що результат не виправдав очікувань, і дякую, що написали. Я передала це майстру, щоб розібралися особисто. Розкажіть, коли була процедура і що саме не так, і залиште телефон або пошту, щоб із вами зв'язалися.",
  },
  ack: { en: "Alright. If any questions come up, just write.", ru: "Хорошо. Если появятся вопросы, пишите.", uk: "Добре. Якщо з'являться питання, пишіть." },
  objExpensive: {
    en: "I understand, it's an important decision. What worries you more: the total amount, or whether the result will be worth it? The specialist can explain at a consultation what the price is made of and suggest an option for your goals, and you decide calmly.",
    ru: "Понимаю, это важное решение. Что смущает больше: общая сумма или сомнение, что результат оправдает вложение? На консультации мастер объяснит, из чего складывается стоимость, и подберёт вариант под ваши цели, а вы решите спокойно.",
    uk: "Розумію, це важливе рішення. Що непокоїть більше: загальна сума чи сумнів, що результат виправдає вкладення? На консультації майстер пояснить, з чого складається вартість, і підбере варіант під ваші цілі, а ви вирішите спокійно.",
  },
  objThink: {
    en: "Of course, a decision like this shouldn't be rushed. If you have questions about care or what's safe for your hair, write and I'll answer. When you're ready, we'll find a time.",
    ru: "Конечно, такое решение лучше не принимать в спешке. Если появятся вопросы про уход или безопасность для ваших волос, пишите, отвечу. Когда будете готовы, подберём время.",
    uk: "Звісно, таке рішення краще не ухвалювати нашвидкуруч. Якщо з'являться питання про догляд чи безпеку для вашого волосся, пишіть, відповім. Коли будете готові, підберемо час.",
  },
  objCheaper: {
    en: "Comparing is perfectly normal. The price of extensions depends on the material, the number of bonds and how it's matched to your hair, so it's worth comparing like with like. Here is what to look at for a fair comparison: the material, the number of bonds and how it is matched to your hair. At a consultation the specialist will show how it adds up in your case.",
    ru: "Сравнивать нормально. Цена наращивания зависит от материала, количества капсул и того, как подобрано под ваши волосы, поэтому важно сравнивать одно с одним. Вот на что смотреть, чтобы сравнение было честным: материал, количество капсул и подбор под ваши волосы. На консультации мастер покажет, как это складывается именно у вас.",
    uk: "Порівнювати нормально. Ціна нарощування залежить від матеріалу, кількості капсул і того, як підібрано під ваше волосся, тому важливо порівнювати одне з одним. Ось на що дивитися, щоб порівняння було чесним: матеріал, кількість капсул і підбір під ваше волосся. На консультації майстер покаже, як це складається саме у вас.",
  },
  objFear: {
    en: "That worry is reasonable: any method puts some load on your own hair, and a lot depends on how it's matched, the weight and the care. That's why the specialist first looks at your hair and tells you honestly whether extensions suit you. What are your hair like now: thin, coloured, anything bothering you?",
    ru: "Этот страх разумный: у любого метода есть нагрузка на свои волосы, и многое зависит от подбора, веса и ухода. Поэтому мастер сначала смотрит ваши волосы и честно говорит, подходит ли вам наращивание. Какие у вас сейчас волосы: тонкие, окрашенные, что-то уже беспокоит?",
    uk: "Цей страх розумний: у будь-якого методу є навантаження на власне волосся, і багато що залежить від підбору, ваги та догляду. Тому майстер спершу дивиться ваше волосся і чесно каже, чи підходить вам нарощування. Яке у вас волосся зараз: тонке, фарбоване, щось уже турбує?",
  },
  slotsIntro: { en: "Here are the nearest free times:", ru: "Вот ближайшее свободное время:", uk: "Ось найближчий вільний час:" },
  slotsNoMatch: { en: "I have nothing free at exactly that time.", ru: "На это время свободного места нет.", uk: "На цей час вільного місця немає." },
  slotsPick: { en: "Choose a time and I'll take you to the booking step.", ru: "Выберите время, и я перейду к оформлению записи.", uk: "Оберіть час, і я перейду до оформлення запису." },
  noSlots: { en: "I can't see free times for that request right now. Leave a phone number or email and I'll put you on the waiting list and pass this to the specialist: you will be contacted if a time opens up.", ru: "Сейчас я не вижу свободного времени по этому запросу. Оставьте телефон или почту: я внесу вас в лист ожидания и передам мастеру, с вами свяжутся, если время освободится.", uk: "Зараз я не бачу вільного часу за цим запитом. Залиште телефон або пошту: я внесу вас до листа очікування й передам майстру, з вами зв'яжуться, якщо час звільниться." },
  waitAdded: { en: "You are on the waiting list.", ru: "Вы в листе ожидания.", uk: "Ви в листі очікування." },
  consultQ: { en: "To give you an honest figure, the specialist needs to see your hair first. Write “book” and I will show the free times for a consultation.", ru: "Чтобы назвать честную цифру, мастеру нужно сначала увидеть ваши волосы. Напишите «записаться», и я покажу свободное время для консультации.", uk: "Щоб назвати чесну цифру, майстру потрібно спершу побачити ваше волосся. Напишіть «записатися», і я покажу вільний час для консультації." },
  medical: {
    en: "I'm an AI assistant and can't assess symptoms or give medical advice. I've passed your message to the specialist. If you feel unwell or it's urgent, please contact a medical professional. Please leave a phone number or email so the specialist can reach you.",
    ru: "Я ИИ-ассистент и не могу оценивать симптомы или давать медицинские советы. Я передала ваше сообщение мастеру. Если вам плохо или это срочно, обратитесь к врачу. Оставьте телефон или почту, чтобы мастер мог с вами связаться.",
    uk: "Я ШІ-асистент і не можу оцінювати симптоми чи давати медичні поради. Я передала ваше повідомлення майстру. Якщо вам погано або це терміново, зверніться до лікаря. Залиште телефон або пошту, щоб майстер міг зв'язатися з вами.",
  },
  human: {
    en: "Of course. I've passed this to the specialist. Please leave a phone number or email so they can reach you.",
    ru: "Конечно. Я передала это мастеру. Оставьте телефон или почту, чтобы он мог с вами связаться.",
    uk: "Звісно. Я передала це майстру. Залиште телефон або пошту, щоб він міг зв'язатися з вами.",
  },
  vipUrgent: { en: "I have passed your urgent request to the specialist. She will suggest a time herself.", ru: "Передала вашу срочную просьбу мастеру. Время предложит она сама.", uk: "Передала ваше термінове прохання майстру. Час запропонує вона сама." },
  busy: {
    en: "The specialist is with a client right now and will reply as soon as she is free.",
    ru: "Мастер сейчас на процедуре и ответит, как только освободится.",
    uk: "Майстер зараз на процедурі й відповість, щойно звільниться.",
  },
  unknown: {
    en: "I don't have approved information on that, and I don't want to guess. I've passed your question to the specialist. Please leave a phone number or email so they can answer you.",
    ru: "Утверждённой информации по этому вопросу у меня нет, и гадать я не хочу. Я передала ваш вопрос мастеру. Оставьте телефон или почту, чтобы он мог вам ответить.",
    uk: "Затвердженої інформації з цього питання у мене немає, і гадати я не хочу. Я передала ваше питання майстру. Залиште телефон або пошту, щоб він міг вам відповісти.",
  },
  contactSaved: { en: "Thank you, I've added your contact to the request. The specialist will reply.", ru: "Спасибо, я добавила ваш контакт к обращению. Мастер ответит.", uk: "Дякую, я додала ваш контакт до звернення. Майстер відповість." },
  contactNoCase: { en: "Thanks. To book a time, choose a free slot on the booking page, or ask me for free times.", ru: "Спасибо. Чтобы записаться, выберите свободное время на странице записи или попросите меня показать время.", uk: "Дякую. Щоб записатися, оберіть вільний час на сторінці запису або попросіть мене показати час." },
  greeting: { en: "How can I help? You can ask about the consultation, the services or free times.", ru: "Чем могу помочь? Можно спросить про консультацию, услуги или свободное время.", uk: "Чим можу допомогти? Можна запитати про консультацію, послуги або вільний час." },
  eduIntro: { en: "This is general educational information, not a diagnosis.", ru: "Это общая образовательная информация, а не диагноз.", uk: "Це загальна освітня інформація, а не діагноз." },
  eduDraft: { en: "(the article is awaiting the specialist's approval)", ru: "(статья на утверждении у мастера)", uk: "(стаття на затвердженні в майстра)" },
  eduRead: { en: "Read more in the knowledge library:", ru: "Подробнее в библиотеке знаний:", uk: "Детальніше в бібліотеці знань:" },
  eduConsult: { en: "For personal advice, a consultation is best. If there is pain, inflammation, patches or sudden heavy shedding, please see a doctor.", ru: "Для индивидуальных рекомендаций лучше записаться на консультацию. При боли, воспалении, очагах или внезапном сильном выпадении обратитесь к врачу.", uk: "Для індивідуальних рекомендацій краще записатися на консультацію. За болю, запалення, осередків або раптового сильного випадіння зверніться до лікаря." },
  free: { en: "free", ru: "бесплатно", uk: "безкоштовно" },
  priceFrom: { en: "from", ru: "от", uk: "від" },
  priceConfirmed: { en: "Confirmed prices:", ru: "Подтверждённые цены:", uk: "Підтверджені ціни:" },
};

/* ---------- утверждённая база знаний: только активная опубликованная версия ---------- */
type Snap = { key: string; topic: string; locale: string; title: string; answer: string }[];
export async function activeKnowledge(db: Db, tenantId: string) {
  const v = await one<{ version: number; snapshot: Snap }>(db, "SELECT version,snapshot FROM knowledge_versions WHERE tenant_id=?1 AND active=1", [tenantId]);
  return v ?? { version: 0, snapshot: [] as Snap };
}
function article(kb: Snap, topic: string, locale: Locale) {
  return kb.find((a) => a.topic === topic && a.locale === locale);
}

/* ---------- диалоги ---------- */
export async function startConversation(db: Db, p: { tenantId: string; locale: Locale; channel?: string; source?: Record<string, string> }) {
  const kb = await activeKnowledge(db, p.tenantId);
  const convId = uuid();
  await db.run("INSERT INTO conversations(id,tenant_id,locale,channel,source,created_at) VALUES (?1,?2,?3,?4,?5,?6)", [convId, p.tenantId, p.locale, p.channel ?? "website", js(p.source ?? {}), nowIso()]);
  const c = { id: convId };
  const text = fillProfile(T.disclosure[p.locale], profileVars(await getProfile(db, p.tenantId), p.locale)).replace("{part}", greeting(Date.now(), p.locale).part);
  await db.run("INSERT INTO messages(id,conversation_id,role,content,knowledge_version,meta,created_at) VALUES (?1,?2,'assistant',?3,?4,?5,?6)", [uuid(), c.id, text, kb.version, js({ kind: "disclosure" }), nowIso()]);
  return { conversationId: c.id, message: text };
}

/** Приветствие по имени один раз за диалог и только если клиент узнан по защищённой ссылке записи */
async function greetOnce(db: Db, tenantId: string, convId: string, locale: Locale, now?: Date): Promise<string | null> {
  const who = await clientContext(db, tenantId, convId, now);
  if (!who || (await one(db, "SELECT 1 x FROM messages WHERE conversation_id=?1 AND json_extract(meta,'$.recognized')=1 LIMIT 1", [convId]))) return null;
  return HELLO[locale](who.firstName);
}

export async function handoff(db: Db, tenantId: string, conversationId: string, reason: string, userText: string): Promise<string> {
  const existing = await one<{ id: string }>(db, "SELECT id FROM handoffs WHERE conversation_id=?1 AND status='open' ORDER BY rowid DESC LIMIT 1", [conversationId]);
  if (existing) return existing.id;
  const msgs = await rows<{ role: string; content: string }>(db, "SELECT role,content FROM messages WHERE conversation_id=?1 AND COALESCE(json_extract(meta,'$.kind'),'') <> 'disclosure' ORDER BY rowid DESC LIMIT 4", [conversationId]);
  const summary = msgs.reverse().filter((m) => m.role === "user").map((m) => m.content).join(" / ").slice(0, 500) || userText.slice(0, 500);
  const hid = uuid();
  await db.run("INSERT INTO handoffs(id,tenant_id,conversation_id,reason,summary,created_at) VALUES (?1,?2,?3,?4,?5,?6)", [hid, tenantId, conversationId, reason, summary, nowIso()]);
  await audit(db, tenantId, "ai", "handoff.create", hid, { reason });
  const known = await clientContext(db, tenantId, conversationId);
  if (known && toolAllowed("addAiNote")) await addAiNote(db, tenantId, known.clientId, `клиент задал вопрос мастеру (${reason}): ${summary.slice(0, 200)}`);
  return hid;
}

export async function handleMessage(db: Db, p: { tenantId: string; conversationId: string; text: string; localeHint: Locale; now?: Date; llm?: (m: ChatMsg[]) => Promise<string | null> }): Promise<AiReply> {
  const conv = await one<{ id: string; locale: string }>(db, "SELECT id,locale FROM conversations WHERE id=?1 AND tenant_id=?2", [p.conversationId, p.tenantId]);
  if (!conv) throw new Error("conversation not found");
  const text = p.text.trim().slice(0, 1000);
  const locale = detectLocale(text, p.localeHint);
  const kbv = await activeKnowledge(db, p.tenantId);
  let intents = classify(text);
  const art = intents.includes("education") ? matchArticle(text, locale) : undefined;
  if (intents.includes("education") && !art) { intents = intents.filter((i) => i !== "education"); if (!intents.length) intents = ["unknown"]; }
  const tools: AiReply["toolResults"] = [];
  const citations: string[] = [];
  const parts: string[] = [];
  let slots: AiReply["slots"];
  let articles: AiReply["articles"];
  let requiresHuman = false;
  let engine: AiReply["engine"] = "scripted-demo";
  let handoffId: string | undefined;
  let recognized = false;

  await db.run("INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES (?1,?2,'user',?3,?4)", [uuid(), conv.id, text.replace(/token=[A-Za-z0-9_-]+/gi, "token=…"), nowIso()]); // секретный токен записи в журнал не пишем
  await db.run("UPDATE conversations SET locale=?2 WHERE id=?1", [conv.id, locale]);

  const primary = intents[0];
  // Перенос и отмена записи: только по защищённой ссылке и только с подтверждением кнопкой (src/lib/ai-actions.ts)
  const wantsCancel = CANCEL_RE.test(text), wantsMove = RESCHEDULE_RE.test(text);
  if (primary !== "medical" && primary !== "human" && (parseManageRef(text) || wantsCancel || wantsMove)) {
    const out = await handleChangeRequest(db, { tenantId: p.tenantId, conversationId: conv.id, text, locale, wants: wantsMove ? "reschedule" : wantsCancel ? "cancel" : null, now: p.now });
    tools.push({ tool: "changeBooking", ok: !out.handoff, detail: out.pending ? "awaiting_confirmation" : out.slots ? "choose_slot" : out.handoff ? "unverified" : "info" });
    if (out.handoff) { handoffId = await handoff(db, p.tenantId, conv.id, "change_booking", text.replace(/token=[A-Za-z0-9_-]+/gi, "token=…")); requiresHuman = true; tools.push({ tool: "requestHandoff", ok: true, detail: handoffId }); }
    const hi = await greetOnce(db, p.tenantId, conv.id, locale, p.now);
    const msg = hi ? `${hi} ${out.message}` : out.message;
    if (hi) tools.push({ tool: "recognizeClient", ok: true, detail: "greeted" });
    await db.run("INSERT INTO messages(id,conversation_id,role,content,knowledge_version,meta,created_at) VALUES (?1,?2,'assistant',?3,?4,?5,?6)", [uuid(), conv.id, msg, kbv.version, js({ intents: ["booking"], citations, tools, engine, recognized: !!hi }), nowIso()]);
    return { message: msg, locale, intent: "booking", knowledgeVersion: kbv.version, citations, slots: out.slots, pending: out.pending, requiresHuman, handoffId, toolResults: tools, engine };
  }
  // Срочная запись VIP-клиента: ИИ ничего не бронирует, он передаёт запрос мастеру, а план предлагает мастер
  if (/(срочн|как можно скорее|сегодня же|urgent|asap|терміново)/i.test(text) && primary !== "medical") {
    const who = await clientContext(db, p.tenantId, conv.id, p.now);
    if (who && (await isVip(db, p.tenantId, who.clientId)) && (await requestVipUrgent(db, p.tenantId, who.clientId, text.slice(0, 300)))) {
      handoffId = await handoff(db, p.tenantId, conv.id, "vip_urgent", text);
      tools.push({ tool: "requestHandoff", ok: true, detail: "vip_urgent" });
      const msg = (await isMasterBusy(db, p.tenantId)) ? `${T.vipUrgent[locale]} ${T.busy[locale]}` : T.vipUrgent[locale];
      await db.run("INSERT INTO messages(id,conversation_id,role,content,knowledge_version,meta,created_at) VALUES (?1,?2,'assistant',?3,?4,?5,?6)", [uuid(), conv.id, msg, kbv.version, js({ intents: ["booking"], citations, tools, engine }), nowIso()]);
      return { message: msg, locale, intent: "booking", knowledgeVersion: kbv.version, citations, requiresHuman: true, handoffId, toolResults: tools, engine };
    }
  }
  // Цены из таблицы услуг и реальные слоты календаря: выполняются кодом, а не моделью
  const priceAndSlots = async () => {
    if (intents.includes("price")) {
      // Цены только из таблицы услуг; неподтверждённые не называем
      const confirmed = (await listServices(db, p.tenantId)).filter((s) => s.price_mode !== "unconfirmed" && s.price_from_cents != null);
      if (confirmed.length) {
        parts.push(T.priceConfirmed[locale] + " " + confirmed.map((s) => `${s.title_i18n[locale]}: ${s.price_from_cents === 0 ? T.free[locale] : (s.price_mode === "from" ? T.priceFrom[locale] + " " : "") + "€" + (s.price_from_cents! / 100).toFixed(0)}`).join("; "));
        tools.push({ tool: "getServices", ok: true, detail: `${confirmed.length} confirmed prices` });
      }
    }
    // Слоты — только из реального календаря
    const wantsSlots = intents.includes("booking") || intents.includes("price") || intents.includes("consultation") || intents.includes("education");
    if (wantsSlots) {
      const svc = (await listServices(db, p.tenantId)).find((s) => s.slug === "consultation");
      if (svc) {
        const prefs = parseTimePrefs(text, p.now ?? new Date());
        const all = await getAvailability(db, { tenantId: p.tenantId, serviceId: svc.id, now: p.now, days: 60 });
        const filtered = hasPrefs(prefs) ? all.filter((s) => slotMatches(new Date(s.startUtc).getTime(), prefs)) : all;
        // На пожелание нет свободного времени: честно говорим об этом и показываем ближайшее из настоящего календаря
        const fallback = hasPrefs(prefs) && filtered.length === 0 && all.length > 0;
        const pick = (fallback ? all : filtered).slice(0, 4);
        tools.push({ tool: "getAvailability", ok: true, detail: `${pick.length} slots` });
        if (pick.length && (intents.includes("booking") || intents.includes("consultation") || intents.includes("education"))) {
          slots = pick.map((s) => ({ startUtc: s.startUtc, label: formatLocal(new Date(s.startUtc).getTime(), locale), serviceId: svc.id }));
          parts.push((fallback ? T.slotsNoMatch[locale] + " " : "") + T.slotsIntro[locale] + " " + T.slotsPick[locale]);
        } else if (!pick.length && intents.includes("booking")) {
          handoffId = await handoff(db, p.tenantId, conv.id, "no_slots", text);
          requiresHuman = true;
          parts.push(T.noSlots[locale]);
        } else if (intents.includes("price")) {
          parts.push(T.consultQ[locale]); // одно уточнение/предложение, без давления
        }
      }
    }
  };
  // Вопрос вне сценариев: пробуем модель (Cloudflare Workers AI) по утверждённым знаниям; при отказе, сбое или небезопасном ответе — передача мастеру
  let llmText: string | null = null;
  const llmEligible = intents.every((i) => ["unknown", "extensions", "technique", "preparation", "price", "consultation", "education", "objection"].includes(i));
  const budget = llmEligible ? await aiAllowed(db, p.tenantId, conv.id) : { ok: true as const };
  if (llmEligible && !budget.ok) tools.push({ tool: "llm", ok: false, detail: "limit:" + budget.reason });
  if (llmEligible && budget.ok) {
    const hist = await rows<{ role: string; content: string }>(db, "SELECT role,content FROM messages WHERE conversation_id=?1 AND COALESCE(json_extract(meta,'$.kind'),'') <> 'disclosure' ORDER BY rowid DESC LIMIT 8", [conv.id]);
    const msgs: ChatMsg[] = [{ role: "system", content: buildSystemPrompt(locale, kbv.snapshot, kbv.version, await getProfile(db, p.tenantId)) }, ...hist.reverse().map((m) => ({ role: (m.role === "user" ? "user" : "assistant") as "user" | "assistant", content: m.content }))];
    const out = await (p.llm ?? runLlm)(msgs);
    if (!p.llm) await recordUsage(db, { tenantId: p.tenantId, conversationId: conv.id, source: "dialog", usage: lastUsage });
    if (out && !out.includes(HANDOFF_TOKEN) && answerIsSafe(out)) llmText = out.slice(0, 1200);
    tools.push({ tool: "llm", ok: !!llmText, detail: llmText ? "answered " + lastModel : out ? "refused_or_unsafe" : "unavailable: " + lastLlmError });
  }
  if (llmText) {
    engine = "llm-demo";
    parts.push(llmText);
    if (intents.some((i) => ["price", "consultation", "education"].includes(i))) await priceAndSlots();
  } else if (primary === "complaint") {
    // Недовольство: никаких продаж. Вопрос уходит мастеру; если клиент узнан по ссылке записи, жалоба фиксируется в его карточке.
    const who = await clientContext(db, p.tenantId, conv.id, p.now);
    if (who) { const { addComplaint } = await import("./client-model"); await addComplaint(db, p.tenantId, who.clientId, text.slice(0, 1000), "ai"); tools.push({ tool: "addComplaint", ok: true, detail: "recorded" }); }
    handoffId = await handoff(db, p.tenantId, conv.id, "complaint", text);
    tools.push({ tool: "requestHandoff", ok: true, detail: handoffId });
    requiresHuman = true;
    parts.push(T.complaint[locale]);
  } else if (primary === "ack") {
    parts.push(T.ack[locale]);
  } else if (primary === "objection") {
    const kind = /(дешевле|cheaper|дешевш)/i.test(text) ? T.objCheaper : /(боюсь|страшно|afraid|worried|боюся)/i.test(text) ? T.objFear : /(подума|think about it|not sure|не уверен|сомнева|не впевнен)/i.test(text) ? T.objThink : T.objExpensive;
    parts.push(kind[locale]);
  } else if (primary === "medical" || primary === "human" || primary === "unknown") {
    handoffId = await handoff(db, p.tenantId, conv.id, primary === "medical" ? "medical" : primary === "human" ? "client_requested_human" : "out_of_knowledge", text);
    tools.push({ tool: "requestHandoff", ok: true, detail: handoffId });
    requiresHuman = true;
    parts.push(primary === "medical" ? T.medical[locale] : primary === "human" ? T.human[locale] : T.unknown[locale]);
  } else if (primary === "contact") {
    const open = await one<{ id: string; reason: string }>(db, "SELECT id,reason FROM handoffs WHERE conversation_id=?1 AND status='open' AND contact IS NULL ORDER BY rowid DESC LIMIT 1", [conv.id]);
    const contact = text.match(CONTACT_RE)?.[0];
    if (open && contact) {
      await db.run("UPDATE handoffs SET contact=?1 WHERE id=?2", [contact, open.id]);
      tools.push({ tool: "requestHandoff", ok: true, detail: "contact attached" });
      requiresHuman = true; handoffId = open.id;
      parts.push(T.contactSaved[locale]);
      if (open.reason === "no_slots") {
        const svc = (await listServices(db, p.tenantId)).find((x) => x.slug === "consultation");
        const w = await addToWaitlist(db, p.tenantId, { contact, serviceId: svc?.id, note: "из диалога с ИИ", now: p.now });
        tools.push({ tool: "addToWaitlist", ok: w === "added" || w === "exists", detail: w });
        if (w === "added" || w === "exists") parts.push(T.waitAdded[locale]);
      }
    } else parts.push(T.contactNoCase[locale]);
  } else if (primary === "greeting") {
    parts.push(T.greeting[locale]);
  } else {
    // Образовательный вопрос: краткая выжимка статьи библиотеки + ссылка + предложение консультации
    if (art && intents.includes("education")) {
      const loc = art.langs[locale] ? locale : "ru";
      const draft = art.status !== "approved";
      parts.push([T.eduIntro[locale], art.aiSummary[locale], draft ? T.eduDraft[locale] : ""].filter(Boolean).join(" "));
      articles = [{ slug: art.slug, title: art.langs[loc]!.title, href: `/${locale}/library/${art.slug}`, draft }];
      citations.push(`library:${art.slug}`);
      tools.push({ tool: "matchArticle", ok: true, detail: art.slug });
      parts.push(T.eduConsult[locale]);
    }
    // Сначала отвечаем на заданный вопрос — только из утверждённой версии знаний
    for (const topic of intents.filter((i) => ["price", "technique", "extensions", "consultation", "preparation"].includes(i))) {
      const a = article(kbv.snapshot, topic === "extensions" ? "extensions" : topic, locale);
      if (a) { parts.push(a.answer); citations.push(a.key); }
    }
    await priceAndSlots();
  }

  if (requiresHuman && (await isMasterBusy(db, p.tenantId))) parts.push(T.busy[locale]);
  const hello = await greetOnce(db, p.tenantId, conv.id, locale, p.now);
  if (hello) { parts.unshift(hello); tools.push({ tool: "recognizeClient", ok: true, detail: "greeted" }); recognized = true; }
  const message = parts.join("\n\n");
  await db.run("INSERT INTO messages(id,conversation_id,role,content,knowledge_version,meta,created_at) VALUES (?1,?2,'assistant',?3,?4,?5,?6)", [uuid(), conv.id, message, kbv.version, js({ intents, citations, tools, engine, recognized }), nowIso()]);
  return { message, locale, intent: primary, knowledgeVersion: kbv.version, citations, slots, articles, requiresHuman, handoffId, toolResults: tools, engine };
}
