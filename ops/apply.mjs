// Автонастройка: DNS в Cloudflare, вебхук и проверка домена в Resend, секреты приложения.
// Безопасно запускать много раз. Секреты в лог не печатаются. DRY_RUN=1 ничего не меняет.
import { readFileSync, writeFileSync } from "node:fs";
const cfg = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
const { CLOUDFLARE_API_TOKEN: CF, CLOUDFLARE_ACCOUNT_ID: ACC, RESEND_API_KEY: RS } = process.env;
const DRY = process.env.DRY_RUN === "1";
const log = (m) => console.log(m);
let failed = 0;
const fail = (m) => { failed++; console.log("✗ " + m); };

async function cf(method, path, body) {
  const r = await fetch("https://api.cloudflare.com/client/v4" + path, { method, headers: { Authorization: `Bearer ${CF}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`Cloudflare ${method} ${path.split("?")[0]}: ${r.status} ${(j.errors?.[0]?.message ?? "").slice(0, 120)}${r.status === 403 || r.status === 401 ? " (у токена не хватает прав на это действие)" : ""}`);
  return j.result;
}
async function rs(method, path, body) {
  const r = await fetch("https://api.resend.com" + path, { method, headers: { Authorization: `Bearer ${RS}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${method} ${path}: ${r.status} ${(j.message ?? "").slice(0, 120)}`);
  return j;
}
const step = async (name, fn) => { try { const out = await fn(); log("✓ " + name + (out ? ": " + out : "")); } catch (e) { fail(name + " — " + e.message); } };

if (!CF || !ACC) { fail("Нет секретов CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID в GitHub"); process.exit(1); }

// 1. DNS
for (const d of cfg.dns) await step(`DNS ${d.type} ${d.name}`, async () => {
  const zones = await cf("GET", `/zones?name=${d.zone}`);
  if (!zones[0]) throw new Error("домен не найден в этом аккаунте Cloudflare");
  const z = zones[0].id;
  const have = await cf("GET", `/zones/${z}/dns_records?type=${d.type}&name=${d.name}`);
  if (have.some((r) => r.content === d.content)) return "уже есть";
  if (DRY) return "будет создана";
  await cf("POST", `/zones/${z}/dns_records`, { type: d.type, name: d.name, content: d.content, priority: d.priority, ttl: 1, proxied: false });
  return "создана";
});

// 2. Resend: проверка домена и вебхук
let webhookSecret = null;
if (RS) {
  await step("Resend: проверка домена", async () => {
    const list = await rs("GET", "/domains"); const dom = (list.data ?? []).find((x) => x.name === cfg.resend.domain);
    if (!dom) throw new Error("домен не найден в Resend");
    if (!DRY) await rs("POST", `/domains/${dom.id}/verify`).catch(() => {});
    return `статус ${dom.status}`;
  });
  await step("Resend: вебхук", async () => {
    const url = cfg.siteUrl + cfg.resend.webhookPath;
    const list = await rs("GET", "/webhooks"); const ex = (list.data ?? []).find((w) => w.endpoint === url);
    if (DRY) return ex ? "уже есть" : "будет создан";
    if (ex) { const full = await rs("GET", `/webhooks/${ex.id}`); if (full.signing_secret) { webhookSecret = full.signing_secret; return "уже есть"; } await rs("DELETE", `/webhooks/${ex.id}`); }
    const c = await rs("POST", "/webhooks", { endpoint: url, events: cfg.resend.events });
    webhookSecret = c.signing_secret ?? null; return webhookSecret ? "создан" : "создан, но секрет не получен";
  });
} else log("• RESEND_API_KEY не задан в GitHub: шаг Resend пропущен");

// 3. Секреты приложения
async function setSecret(name, text) { if (DRY) return; await cf("PUT", `/accounts/${ACC}/workers/scripts/${cfg.worker}/secrets`, { name, text, type: "secret_text" }); }
import { randomBytes } from "node:crypto";
await step("Секрет CRON_SECRET (приложение и будильник)", async () => {
  if (DRY) return "будет записан";
  const v = randomBytes(32).toString("hex");
  await setSecret("CRON_SECRET", v);
  await cf("PUT", `/accounts/${ACC}/workers/scripts/${cfg.worker}-cron/secrets`, { name: "CRON_SECRET", text: v, type: "secret_text" });
  return "записан в оба";
});
if (webhookSecret) await step("Секрет RESEND_WEBHOOK_SECRET", async () => { await setSecret("RESEND_WEBHOOK_SECRET", webhookSecret); return "записан"; });
if (cfg.openToConsentedClients) await step("Пилотный режим: письма всем, кто записался сам и дал согласие", async () => { await setSecret("OUTBOUND_ALLOW_CONSENTED", "true"); return "включён"; });
if (cfg.testAllowlist.length || cfg.openToConsentedClients) {
  await step("Список тестовых адресов", async () => { await setSecret("OUTBOUND_TEST_ALLOWLIST", cfg.testAllowlist.join(",") || "none@invalid"); return cfg.testAllowlist.length + " адр."; });
  await step("Флаг OUTBOUND_LIVE_ENABLED", async () => { await setSecret("OUTBOUND_LIVE_ENABLED", "true"); return "включён"; });
} else log("• testAllowlist пуст: боевой флаг НЕ включается (безопасно)");

// Вход администратора платформы (/platform/login): пароль берётся из секрета GitHub PLATFORM_PASSWORD, не короче 12 знаков
const platformPw = process.env.PLATFORM_PASSWORD || "";
if (platformPw) await step("Секрет PLATFORM_PASSWORD (вход администратора платформы)", async () => {
  if (platformPw.length < 12) return "пропущен: пароль короче 12 знаков";
  await setSecret("PLATFORM_PASSWORD", platformPw); return "записан";
});
// Живой ИИ-консультант: платная модель подключается сама, как только в секретах GitHub появится OPENAI_API_KEY (или ANTHROPIC_API_KEY)
const openaiKey = process.env.OPENAI_API_KEY || process.env.ALISA_OPENAI_API_KEY || "";
if (openaiKey) await step("Секрет OPENAI_API_KEY (ИИ-консультант)", async () => {
  if (!openaiKey.startsWith("sk-")) throw new Error("значение секрета не похоже на ключ OpenAI (ключ начинается с sk-). Проверьте, что в поле Secret вставлен сам ключ, а не его название");
  await setSecret("OPENAI_API_KEY", openaiKey); return "записан";
});
if (process.env.ANTHROPIC_API_KEY) await step("Секрет ANTHROPIC_API_KEY", async () => { await setSecret("ANTHROPIC_API_KEY", process.env.ANTHROPIC_API_KEY); return "записан"; });
if (!openaiKey && !process.env.ANTHROPIC_API_KEY) log("• ИИ: платный ключ не добавлен, консультант отвечает через Cloudflare Workers AI");

// Telegram: бот подключается сам, как только в секретах GitHub появится TELEGRAM_BOT_TOKEN
const TG = process.env.TELEGRAM_BOT_TOKEN;
if (!TG) log("• Telegram: токен бота ещё не добавлен (секрет TELEGRAM_BOT_TOKEN), шаг пропущен");
else if (DRY) log("✓ Telegram: токен есть, будет настроен вебхук");
else {
  const tg = async (m, body = {}) => { const r = await fetch(`https://api.telegram.org/bot${TG}/${m}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json(); if (!j.ok) throw new Error(`${m}: ${j.description}`); return j.result; };
  let username = "";
  await step("Telegram: проверка токена", async () => { username = (await tg("getMe")).username; return "@" + username; });
  if (username) {
    const hook = randomBytes(24).toString("hex");
    await step("Секреты Telegram (токен и секрет вебхука)", async () => { await setSecret("TELEGRAM_BOT_TOKEN", TG); await setSecret("TELEGRAM_WEBHOOK_SECRET", hook); return "записаны"; });
    await step("Telegram: вебхук", async () => { await tg("setWebhook", { url: cfg.siteUrl + "/api/v1/webhooks/telegram", secret_token: hook, allowed_updates: ["message", "callback_query", "my_chat_member"] }); return "установлен"; });
    await step("Telegram: команды и описание бота", async () => {
      await tg("setMyCommands", { commands: [{ command: "start", description: "Начать" }, { command: "stop", description: "Не присылать предложения" }] });
      if (cfg.telegram?.name) await tg("setMyName", { name: cfg.telegram.name });
      if (cfg.telegram?.description) await tg("setMyDescription", { description: cfg.telegram.description });
      if (cfg.telegram?.shortDescription) await tg("setMyShortDescription", { short_description: cfg.telegram.shortDescription });
      return "готово";
    });
    writeFileSync(new URL("./telegram.generated.sql", import.meta.url), `INSERT INTO tenant_telegram(tenant_id,enabled,bot_username,updated_at) SELECT id,1,'${username.replace(/[^A-Za-z0-9_]/g, "")}',datetime('now') FROM tenants WHERE true ON CONFLICT(tenant_id) DO UPDATE SET enabled=1,bot_username=excluded.bot_username,updated_at=excluded.updated_at;\n`);
  }
}

process.exit(failed ? 1 : 0);
