// Автонастройка: DNS в Cloudflare, вебхук и проверка домена в Resend, секреты приложения.
// Безопасно запускать много раз. Секреты в лог не печатаются. DRY_RUN=1 ничего не меняет.
import { readFileSync } from "node:fs";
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
await step("Секрет CRON_SECRET (запуск по расписанию)", async () => { if (DRY) return "будет записан"; await setSecret("CRON_SECRET", randomBytes(32).toString("hex")); return "записан"; });
if (webhookSecret) await step("Секрет RESEND_WEBHOOK_SECRET", async () => { await setSecret("RESEND_WEBHOOK_SECRET", webhookSecret); return "записан"; });
if (cfg.openToConsentedClients) await step("Пилотный режим: письма всем, кто записался сам и дал согласие", async () => { await setSecret("OUTBOUND_ALLOW_CONSENTED", "true"); return "включён"; });
if (cfg.testAllowlist.length || cfg.openToConsentedClients) {
  await step("Список тестовых адресов", async () => { await setSecret("OUTBOUND_TEST_ALLOWLIST", cfg.testAllowlist.join(",") || "none@invalid"); return cfg.testAllowlist.length + " адр."; });
  await step("Флаг OUTBOUND_LIVE_ENABLED", async () => { await setSecret("OUTBOUND_LIVE_ENABLED", "true"); return "включён"; });
} else log("• testAllowlist пуст: боевой флаг НЕ включается (безопасно)");

// 4. Расписание запуска (раз в 15 минут): проверяем и при необходимости ставим
await step("Расписание запуска рассылок", async () => {
  const base = `/accounts/${ACC}/workers/scripts/${cfg.worker}`;
  const cur = await cf("GET", base + "/schedules");
  const have = (cur?.schedules ?? []).map((x) => x.cron);
  if (have.includes("*/15 * * * *")) return "уже стоит: " + have.join(", ");
  if (DRY) return "будет установлено";
  await cf("PUT", base + "/schedules", [{ cron: "*/15 * * * *" }]);
  return "установлено";
});
process.exit(failed ? 1 : 0);
