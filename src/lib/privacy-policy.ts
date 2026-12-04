import type { Locale } from "./tenant-profile";

/** Политика конфиденциальности (GDPR, Data Protection Acts 1988–2018, S.I. 336/2011). Сроки хранения здесь и в src/lib/retention.ts должны совпадать. */
export type Section = { h: string; p?: string[]; li?: string[] };
export type Policy = { title: string; updated: string; intro: string; sections: Section[] };
export const RETENTION = { chatMonths: 12, clientYearsAfterLastVisit: 3, accountingYears: 6, logsDays: 90 } as const;
export const POLICY_UPDATED = "2026-12-04";

export const POLICY: Record<Locale, Policy> = {
  en: {
    title: "Privacy policy", updated: "Last updated: 4 December 2026",
    intro: "This policy explains how MK Extension Studio by Mila (“the studio”, “we”) in Dublin, Ireland uses your personal data when you use this website, the booking form, the online assistant, Telegram or our emails. We follow the EU General Data Protection Regulation (GDPR), the Irish Data Protection Acts 1988 to 2018 and the ePrivacy Regulations (S.I. 336 of 2011).",
    sections: [
      { h: "Who is responsible for your data", p: ["The studio is the data controller. You can contact us about your data through the contact page of this website or by replying to any email we send you. We are a small business and have not appointed a Data Protection Officer, because the law does not require one for us."] },
      { h: "What we collect", li: [
        "Booking details: your name, your email or phone number, the chosen service, date and time, and the language you use.",
        "What you tell us yourself: notes and wishes about your visit, and, only if you choose to tell us, information such as allergies or scalp and hair conditions that matter for safe work. This can be health information, which is a special category of data.",
        "Messages: what you write to the online assistant, to the studio in Telegram, or by email, and our replies.",
        "Your choices: whether you agreed to offers, when, and where, and whether you have unsubscribed.",
        "Technical data: your IP address and device information are processed by our hosting provider for security and to keep the site running. We also keep the page you came from (for example a link from Instagram) with your booking so that we know which channel works.",
        "Payments: the amount and method of payment you made to the studio for a visit (we do not store card numbers; we do not take card payments through this website)."] },
      { h: "Why we use your data and on what legal basis", li: [
        "To handle your booking, remind you about it and let you change or cancel it: performance of the service you asked for (Article 6(1)(b) GDPR).",
        "To answer your questions through the assistant, Telegram or email: the same basis, and our legitimate interest in running the studio (Article 6(1)(f)).",
        "To send occasional offers and follow-up suggestions: only with your consent (Article 6(1)(a)) and in line with the ePrivacy Regulations. You can say no when booking and still book. You can withdraw consent at any time.",
        "Health information you choose to share: only with your explicit consent (Article 9(2)(a)). We use it only to do the work safely.",
        "To keep accounts and tax records: a legal obligation (Article 6(1)(c)).",
        "To keep the site secure and prevent abuse: our legitimate interest (Article 6(1)(f))."] },
      { h: "The online assistant", p: ["The assistant is an automated program, not a person. It answers general questions from approved information and helps you pick a time. It does not decide anything that has legal or similarly significant effect on you, it does not diagnose, and it passes questions it cannot answer to the studio. Please do not send it more health detail than you want us to know. The text of your conversation is processed by the artificial intelligence services we use (see “Who receives your data”), and the studio can read it."] },
      { h: "Who receives your data", p: ["We do not sell your data. We use trusted service providers that process data on our instructions (processors):"], li: [
        "Cloudflare: hosting of this website and our database, and the artificial intelligence models used for the assistant.",
        "Resend: sending our emails (confirmations, reminders and, with your consent, offers).",
        "Telegram: if you contact us or choose to receive messages there.",
        "An artificial intelligence provider, when the studio has switched one on for the assistant.",
        "Our accountant or the Revenue Commissioners, where the law requires."], },
      { h: "Transfers outside the European Economic Area", p: ["Some providers are based in or have staff in the United States. Where your data is transferred outside the EEA we rely on the safeguards those providers offer under GDPR, such as the EU–US Data Privacy Framework or standard contractual clauses approved by the European Commission."] },
      { h: "How long we keep your data", li: [
        `Assistant conversations: ${RETENTION.chatMonths} months, then deleted.`,
        `Your client record (name, contact, notes, history): ${RETENTION.clientYearsAfterLastVisit} years after your last visit or contact, then your name and contact are removed.`,
        `Records of payments and visits needed for accounts: ${RETENTION.accountingYears} years, in line with Revenue record-keeping rules. After you are removed these records no longer show your name.`,
        "Your consent choices: for as long as we may contact you, and a short record of withdrawal or unsubscribe so that we do not write to you again.",
        `Security logs: up to ${RETENTION.logsDays} days.`] },
      { h: "Your rights", p: ["You have the right to: see the data we hold about you and get a copy; correct it; have it deleted; restrict or object to some uses; receive your data in a portable form; and withdraw your consent at any time (this does not affect what we did before). Ask us through the contact page or by replying to any email and we will answer within one month. We may need to confirm that you are the person the data is about before we share it."] },
      { h: "Complaints", p: ["If you are not happy with how we use your data, please tell us first. You also have the right to complain to the Data Protection Commission: 6 Pembroke Row, Dublin 2, D02 X963, Ireland; website dataprotection.ie."] },
      { h: "Offers and unsubscribing", p: ["We send offers only if you agreed. Every offer contains a link to unsubscribe in one step, and in Telegram you can stop them with /stop. Messages about a booking you made (confirmation, reminders, changes) will still reach you, because they are part of the service."] },
      { h: "Cookies and similar technology", p: ["This website does not use advertising or tracking cookies. Your browser keeps a small temporary note (session storage) so the assistant can continue the conversation and so we know which link brought you here; it is cleared when you close the tab. A sign-in cookie is used only on the studio’s private pages."] },
      { h: "Children", p: ["Our services are for adults. If you are under 16, please ask a parent or guardian to book with you."] },
      { h: "Changes to this policy", p: ["If we change how we use your data we will update this page and its date."] },
    ],
  },
  ru: {
    title: "Политика конфиденциальности", updated: "Обновлено: 4 декабря 2026",
    intro: "Здесь объясняется, как MK Extension Studio by Mila (далее «студия», «мы») в Дублине, Ирландия, использует ваши персональные данные, когда вы пользуетесь сайтом, формой записи, онлайн-ассистентом, Telegram или нашими письмами. Мы следуем Общему регламенту ЕС по защите данных (GDPR), ирландским законам о защите данных 1988–2018 годов и правилам об электронных коммуникациях (ePrivacy Regulations, S.I. 336 of 2011).",
    sections: [
      { h: "Кто отвечает за ваши данные", p: ["Контролёр данных: студия. По вопросам о ваших данных можно написать через страницу «Контакты» на сайте или ответить на любое наше письмо. Мы небольшой бизнес и не назначали ответственного за защиту данных (DPO), потому что закон этого от нас не требует."] },
      { h: "Какие данные мы собираем", li: [
        "Данные записи: имя, email или телефон, выбранная услуга, дата и время, язык общения.",
        "То, что вы рассказываете сами: пожелания к визиту и, только если вы сами решите сообщить, сведения вроде аллергий или состояния кожи головы и волос, важные для безопасной работы. Это могут быть данные о здоровье, особая категория данных.",
        "Сообщения: что вы пишете онлайн-ассистенту, студии в Telegram или по email, и наши ответы.",
        "Ваши выбор и согласия: согласились ли вы на предложения, когда и где, отписались ли.",
        "Технические данные: ваш IP-адрес и сведения об устройстве обрабатывает хостинг-провайдер для безопасности и работы сайта. Мы также сохраняем, откуда вы пришли (например, по ссылке из Instagram), вместе с записью, чтобы понимать, какой канал работает.",
        "Оплата: сумма и способ оплаты за визит в студию (номера карт мы не храним, оплату картой через сайт не принимаем)."] },
      { h: "Зачем мы используем данные и на каком основании", li: [
        "Чтобы оформить запись, напомнить о ней и дать вам возможность перенести или отменить: исполнение услуги, о которой вы просили (ст. 6(1)(b) GDPR).",
        "Чтобы отвечать на ваши вопросы через ассистента, Telegram или email: то же основание и наш законный интерес вести студию (ст. 6(1)(f)).",
        "Чтобы изредка присылать предложения и напоминать о повторном визите: только с вашего согласия (ст. 6(1)(a)) и по правилам ePrivacy. При записи можно отказаться и всё равно записаться. Согласие можно отозвать в любой момент.",
        "Сведения о здоровье, которыми вы решили поделиться: только с вашего явного согласия (ст. 9(2)(a)). Мы используем их лишь чтобы работать безопасно.",
        "Чтобы вести учёт и налоговые записи: требование закона (ст. 6(1)(c)).",
        "Чтобы сайт был безопасным и защищённым от злоупотреблений: наш законный интерес (ст. 6(1)(f))."] },
      { h: "Онлайн-ассистент", p: ["Ассистент это автоматическая программа, а не человек. Он отвечает на общие вопросы по утверждённой информации и помогает выбрать время. Он ничего не решает с юридическими или сопоставимыми последствиями для вас, не ставит диагнозов и передаёт студии вопросы, на которые не может ответить. Пожалуйста, не сообщайте ему о здоровье больше, чем готовы рассказать нам. Текст вашей переписки обрабатывают сервисы искусственного интеллекта, которыми мы пользуемся (см. «Кто получает ваши данные»), и студия может его прочитать."] },
      { h: "Кто получает ваши данные", p: ["Мы не продаём ваши данные. Мы пользуемся проверенными сервисами, которые обрабатывают данные по нашему поручению (обработчики):"], li: [
        "Cloudflare: хостинг сайта и базы данных, а также модели искусственного интеллекта для ассистента.",
        "Resend: отправка наших писем (подтверждения, напоминания и, с вашего согласия, предложения).",
        "Telegram: если вы пишете нам там или выбрали получать сообщения там.",
        "Провайдер искусственного интеллекта, если студия включила его для ассистента.",
        "Наш бухгалтер или налоговая служба (Revenue Commissioners), если этого требует закон."] },
      { h: "Передача данных за пределы Европейской экономической зоны", p: ["Часть провайдеров находится в США или имеет там сотрудников. Если данные передаются за пределы ЕЭЗ, мы опираемся на гарантии, которые эти провайдеры предоставляют по GDPR: например, Data Privacy Framework ЕС и США или стандартные договорные условия, утверждённые Европейской комиссией."] },
      { h: "Как долго мы храним данные", li: [
        `Разговоры с ассистентом: ${RETENTION.chatMonths} месяцев, затем удаляются.`,
        `Ваша карточка клиента (имя, контакт, заметки, история): ${RETENTION.clientYearsAfterLastVisit} года после последнего визита или обращения, затем имя и контакт удаляются.`,
        `Записи об оплатах и визитах, нужные для учёта: ${RETENTION.accountingYears} лет, как требуют правила Revenue о хранении документов. После удаления карточки эти записи уже не содержат вашего имени.`,
        "Ваши согласия: пока мы можем вам писать, а также краткая отметка об отзыве согласия или отписке, чтобы мы больше вам не писали.",
        `Журналы безопасности: до ${RETENTION.logsDays} дней.`] },
      { h: "Ваши права", p: ["Вы вправе: узнать, какие данные о вас у нас есть, и получить копию; исправить их; потребовать удаления; ограничить или возразить против некоторых видов использования; получить данные в переносимом виде; в любой момент отозвать согласие (это не влияет на то, что было сделано раньше). Напишите через страницу «Контакты» или ответом на любое письмо, мы ответим в течение одного месяца. Перед выдачей данных нам может понадобиться убедиться, что вы тот человек, о ком эти данные."] },
      { h: "Жалобы", p: ["Если вас не устраивает, как мы используем данные, сначала напишите нам. Вы также вправе пожаловаться в Комиссию по защите данных (Data Protection Commission): 6 Pembroke Row, Dublin 2, D02 X963, Ireland; сайт dataprotection.ie."] },
      { h: "Предложения и отписка", p: ["Предложения мы присылаем только тем, кто согласился. В каждом предложении есть ссылка для отписки в один шаг, а в Telegram их можно остановить командой /stop. Сообщения о вашей записи (подтверждение, напоминания, изменения) продолжат приходить, потому что они часть услуги."] },
      { h: "Cookie и похожие технологии", p: ["Сайт не использует рекламные и отслеживающие cookie. Браузер хранит небольшую временную запись (session storage), чтобы ассистент мог продолжить разговор и чтобы мы знали, по какой ссылке вы пришли; она очищается при закрытии вкладки. Cookie для входа используется только на закрытых страницах студии."] },
      { h: "Дети", p: ["Наши услуги для взрослых. Если вам меньше 16 лет, пожалуйста, запишитесь вместе с родителем или опекуном."] },
      { h: "Изменения политики", p: ["Если мы изменим способ использования данных, мы обновим эту страницу и дату."] },
    ],
  },
  uk: {
    title: "Політика конфіденційності", updated: "Оновлено: 4 грудня 2026",
    intro: "Тут пояснюється, як MK Extension Studio by Mila (далі «студія», «ми») у Дубліні, Ірландія, використовує ваші персональні дані, коли ви користуєтеся сайтом, формою запису, онлайн-асистентом, Telegram або нашими листами. Ми дотримуємося Загального регламенту ЄС із захисту даних (GDPR), ірландських законів про захист даних 1988–2018 років та правил про електронні комунікації (ePrivacy Regulations, S.I. 336 of 2011).",
    sections: [
      { h: "Хто відповідає за ваші дані", p: ["Контролер даних: студія. З питань про ваші дані можна написати через сторінку «Контакти» на сайті або відповісти на будь-який наш лист. Ми невеликий бізнес і не призначали відповідального за захист даних (DPO), бо закон цього від нас не вимагає."] },
      { h: "Які дані ми збираємо", li: [
        "Дані запису: ім’я, email або телефон, обрана послуга, дата й час, мова спілкування.",
        "Те, що ви розповідаєте самі: побажання до візиту і, лише якщо ви самі вирішите повідомити, відомості на кшталт алергій чи стану шкіри голови та волосся, важливі для безпечної роботи. Це можуть бути дані про здоров’я, особлива категорія даних.",
        "Повідомлення: що ви пишете онлайн-асистенту, студії в Telegram або email, і наші відповіді.",
        "Ваш вибір і згоди: чи погодилися ви на пропозиції, коли й де, чи відписалися.",
        "Технічні дані: вашу IP-адресу та відомості про пристрій обробляє хостинг-провайдер для безпеки й роботи сайту. Ми також зберігаємо, звідки ви прийшли (наприклад, за посиланням з Instagram), разом із записом, щоб розуміти, який канал працює.",
        "Оплата: сума й спосіб оплати за візит до студії (номери карток ми не зберігаємо, оплату карткою через сайт не приймаємо)."] },
      { h: "Навіщо ми використовуємо дані та на якій підставі", li: [
        "Щоб оформити запис, нагадати про нього й дати змогу перенести чи скасувати: виконання послуги, яку ви замовили (ст. 6(1)(b) GDPR).",
        "Щоб відповідати на ваші питання через асистента, Telegram чи email: та сама підстава та наш законний інтерес вести студію (ст. 6(1)(f)).",
        "Щоб зрідка надсилати пропозиції та нагадувати про повторний візит: лише з вашої згоди (ст. 6(1)(a)) та за правилами ePrivacy. Під час запису можна відмовитися й однаково записатися. Згоду можна відкликати будь-коли.",
        "Відомості про здоров’я, якими ви вирішили поділитися: лише з вашої явної згоди (ст. 9(2)(a)). Ми використовуємо їх тільки щоб працювати безпечно.",
        "Щоб вести облік і податкові записи: вимога закону (ст. 6(1)(c)).",
        "Щоб сайт був безпечним і захищеним від зловживань: наш законний інтерес (ст. 6(1)(f))."] },
      { h: "Онлайн-асистент", p: ["Асистент це автоматична програма, а не людина. Він відповідає на загальні питання за затвердженою інформацією та допомагає обрати час. Він нічого не вирішує з юридичними чи подібними наслідками для вас, не ставить діагнозів і передає студії питання, на які не може відповісти. Будь ласка, не повідомляйте йому про здоров’я більше, ніж готові розповісти нам. Текст вашого листування обробляють сервіси штучного інтелекту, якими ми користуємося (див. «Хто отримує ваші дані»), і студія може його прочитати."] },
      { h: "Хто отримує ваші дані", p: ["Ми не продаємо ваші дані. Ми користуємося перевіреними сервісами, які обробляють дані за нашим дорученням (обробники):"], li: [
        "Cloudflare: хостинг сайту й бази даних, а також моделі штучного інтелекту для асистента.",
        "Resend: надсилання наших листів (підтвердження, нагадування та, з вашої згоди, пропозиції).",
        "Telegram: якщо ви пишете нам там або обрали отримувати повідомлення там.",
        "Провайдер штучного інтелекту, якщо студія увімкнула його для асистента.",
        "Наш бухгалтер або податкова служба (Revenue Commissioners), якщо цього вимагає закон."] },
      { h: "Передача даних за межі Європейської економічної зони", p: ["Частина провайдерів розташована в США або має там працівників. Якщо дані передаються за межі ЄЕЗ, ми спираємося на гарантії, які ці провайдери надають за GDPR: наприклад, Data Privacy Framework ЄС і США або стандартні договірні умови, затверджені Європейською комісією."] },
      { h: "Як довго ми зберігаємо дані", li: [
        `Розмови з асистентом: ${RETENTION.chatMonths} місяців, потім видаляються.`,
        `Ваша картка клієнта (ім’я, контакт, нотатки, історія): ${RETENTION.clientYearsAfterLastVisit} роки після останнього візиту чи звернення, потім ім’я та контакт видаляються.`,
        `Записи про оплати й візити, потрібні для обліку: ${RETENTION.accountingYears} років, як вимагають правила Revenue про зберігання документів. Після видалення картки ці записи вже не містять вашого імені.`,
        "Ваші згоди: доки ми можемо вам писати, а також коротка позначка про відкликання згоди чи відписку, щоб ми більше вам не писали.",
        `Журнали безпеки: до ${RETENTION.logsDays} днів.`] },
      { h: "Ваші права", p: ["Ви маєте право: дізнатися, які дані про вас у нас є, і отримати копію; виправити їх; вимагати видалення; обмежити чи заперечити проти деяких способів використання; отримати дані в переносному вигляді; будь-коли відкликати згоду (це не впливає на те, що було зроблено раніше). Напишіть через сторінку «Контакти» або відповіддю на будь-який лист, ми відповімо протягом одного місяця. Перед наданням даних нам може знадобитися переконатися, що ви та людина, про яку ці дані."] },
      { h: "Скарги", p: ["Якщо вас не влаштовує, як ми використовуємо дані, спершу напишіть нам. Ви також маєте право поскаржитися до Комісії із захисту даних (Data Protection Commission): 6 Pembroke Row, Dublin 2, D02 X963, Ireland; сайт dataprotection.ie."] },
      { h: "Пропозиції та відписка", p: ["Пропозиції ми надсилаємо лише тим, хто погодився. У кожній пропозиції є посилання для відписки в один крок, а в Telegram їх можна зупинити командою /stop. Повідомлення про ваш запис (підтвердження, нагадування, зміни) продовжать надходити, бо вони частина послуги."] },
      { h: "Cookie та подібні технології", p: ["Сайт не використовує рекламні й відстежувальні cookie. Браузер зберігає невеликий тимчасовий запис (session storage), щоб асистент міг продовжити розмову і щоб ми знали, за яким посиланням ви прийшли; він очищається при закритті вкладки. Cookie для входу використовується лише на закритих сторінках студії."] },
      { h: "Діти", p: ["Наші послуги для дорослих. Якщо вам менше 16 років, будь ласка, запишіться разом із батьком чи опікуном."] },
      { h: "Зміни політики", p: ["Якщо ми змінимо спосіб використання даних, ми оновимо цю сторінку та дату."] },
    ],
  },
};
