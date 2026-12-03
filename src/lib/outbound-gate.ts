import { one, type Db } from "./db";
import { MockTransport, type MessageTransport } from "./transport";

/** R0-04: единый замок для всех каналов. Возвращает причину блокировки или null, если отправка разрешена. */
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
export async function outboundBlock(db: Db, tenantId: string, channel: "email" | "telegram" | string, to: string): Promise<string | null> {
  if (process.env.OUTBOUND_KILL_SWITCH === "1" || process.env.OUTBOUND_KILL_SWITCH === "true") return "kill_switch_global";
  const c = await one<{ paused: number }>(db, "SELECT paused FROM outbound_controls WHERE tenant_id=?1", [tenantId]).catch(() => null);
  if (c?.paused) return "kill_switch_tenant";
  const t = (to ?? "").trim();
  if (channel === "email") { if (!EMAIL_RE.test(t)) return "invalid_email"; return null; } // тестовый список email проверяет getTransportFor
  if (channel === "telegram") {
    if (!/^-?\d{4,20}$/.test(t)) return "invalid_telegram_id";
    if (process.env.OUTBOUND_ALLOW_CONSENTED !== "true" && !list(process.env.OUTBOUND_TEST_TG_ALLOWLIST).includes(t)) return "recipient_not_in_test_list";
    return null;
  }
  return "channel_not_supported"; // новые каналы (Instagram, Messenger, WhatsApp) по умолчанию закрыты, пока их не подключат явно
}
export async function setTenantPaused(db: Db, tenantId: string, paused: boolean, reason: string, nowIso: string) {
  await db.run("INSERT INTO outbound_controls(tenant_id,paused,reason,updated_at) VALUES (?1,?2,?3,?4) ON CONFLICT(tenant_id) DO UPDATE SET paused=?2,reason=?3,updated_at=?4", [tenantId, paused ? 1 : 0, reason, nowIso]);
}
/** Если замок не пускает, живой транспорт заменяется имитацией с понятной причиной. */
export async function gateTransport(db: Db, tenantId: string, channel: string, to: string, tf: { transport: MessageTransport; from?: string; replyTo?: string }) {
  if (tf.transport.name === "mock") return tf;
  const why = await outboundBlock(db, tenantId, channel, to);
  return why ? { transport: new MockTransport(why) as MessageTransport, from: undefined, replyTo: undefined } : tf;
}
