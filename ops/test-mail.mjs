// Пробное письмо на тестовые адреса из config.json (только на них). Печатает результат Resend без ключей.
import { readFileSync } from "node:fs";
const cfg = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));
if (!process.env.RESEND_API_KEY) { console.log("✗ нет RESEND_API_KEY"); process.exit(1); }
if (!cfg.testAllowlist.length) { console.log("✗ тестовый список пуст"); process.exit(1); }
const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": "ops-test-" + Date.now() },
  body: JSON.stringify({ from: `Beauty OS <${cfg.mail.from}>`, to: cfg.testAllowlist, reply_to: cfg.mail.inbound, subject: "Пробное письмо Beauty OS",
    text: "Это пробное письмо из Beauty OS. Если вы его видите, отправка работает. Ответьте на него любым словом: так мы проверим приём входящих.", tags: [{ name: "kind", value: "ops_test" }] }) });
const j = await r.json().catch(() => ({}));
console.log(r.ok && j.id ? `✓ отправлено, id ${j.id}` : `✗ ошибка ${r.status}: ${(j.message ?? "").slice(0, 200)}`);
process.exit(r.ok && j.id ? 0 : 1);
