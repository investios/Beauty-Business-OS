import { extractLinks } from "./links";
import { one, type Db } from "./db";

/** Транспорт исходящих сообщений. Живая отправка через Resend возможна только при ВСЕХ условиях сразу:
 *  1) глобальный флаг OUTBOUND_LIVE_ENABLED=true, 2) секрет RESEND_API_KEY, 3) разрешение салона (tenant_outbound.email_live=1)
 *  и заданный адрес отправителя, 4) адрес получателя есть в OUTBOUND_TEST_ALLOWLIST (тестовый список) ИЛИ включён пилотный режим OUTBOUND_ALLOW_CONSENTED="true" (письма получает любой, кто сам записался и дал согласие; согласия и стоп-лист проверяет lifecycle). Иначе работает MockTransport:
 *  он ничего не отправляет (статус «simulated»). Реальным клиентам письма не уходят, пока вы сами не снимете ограничение списка. */
export type OutMessage = { tenantId: string; to: string; subject: string; body: string; kind: string; idempotencyKey: string; from?: string; replyTo?: string; notificationId?: string; buttons?: { label: string; data: string }[]; unsubscribeUrl?: string };
export type TransportResult = { status: "simulated" | "sent" | "failed"; transport: string; providerId?: string; error?: string; blockedBy?: string };
export interface MessageTransport { readonly name: string; send(msg: OutMessage): Promise<TransportResult> }

export class MockTransport implements MessageTransport {
  readonly name = "mock";
  constructor(private blockedBy?: string) {}
  async send(_msg: OutMessage): Promise<TransportResult> { return { status: "simulated", transport: this.name, blockedBy: this.blockedBy }; }
}

/** «sent» значит только «Resend принял письмо». «Доставлено» приходит позже событием от провайдера. */
export class ResendTransport implements MessageTransport {
  readonly name = "resend";
  constructor(private apiKey: string) {}
  async send(m: OutMessage): Promise<TransportResult> {
    try {
      const ex = extractLinks(m.body);
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": m.idempotencyKey },
        body: JSON.stringify({ from: m.from, to: [m.to], subject: m.subject, text: m.body, html: ex.links.length ? ex.html : undefined, reply_to: m.replyTo || undefined, headers: m.unsubscribeUrl ? { "List-Unsubscribe": `<${m.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined, tags: m.notificationId ? [{ name: "notification_id", value: m.notificationId }] : undefined }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
      if (r.ok && j.id) return { status: "sent", transport: this.name, providerId: j.id };
      return { status: "failed", transport: this.name, error: `resend_${r.status}` };
    } catch { return { status: "failed", transport: this.name, error: "resend_network" }; }
  }
}

export const liveSendRequested = () => process.env.OUTBOUND_LIVE_ENABLED === "true" || process.env.LIFECYCLE_SEND === "1";
const allow = () => (process.env.OUTBOUND_TEST_ALLOWLIST ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);

export type Outbound = { email_live: number; from_address: string | null; reply_to: string | null; inbound_address: string | null };
export const getOutbound = async (db: Db, tenantId: string) => one<Outbound>(db, "SELECT email_live,from_address,reply_to,inbound_address FROM tenant_outbound WHERE tenant_id=?1", [tenantId]).catch(() => null);

/** Выбор транспорта для одного письма. Возвращает причину, если живая отправка не разрешена. */
export async function getTransportFor(db: Db, tenantId: string, to: string): Promise<{ transport: MessageTransport; from?: string; replyTo?: string }> {
  if (process.env.OUTBOUND_LIVE_ENABLED !== "true") return { transport: new MockTransport("global_flag_off") };
  const key = process.env.RESEND_API_KEY;
  if (!key) return { transport: new MockTransport("no_api_key") };
  const o = await getOutbound(db, tenantId);
  if (!o || !o.email_live) return { transport: new MockTransport("tenant_not_allowed") };
  if (!o.from_address) return { transport: new MockTransport("no_from_address") };
  if (process.env.OUTBOUND_ALLOW_CONSENTED !== "true" && !allow().includes(to.trim().toLowerCase())) return { transport: new MockTransport("recipient_not_in_test_list") };
  return { transport: new ResendTransport(key), from: o.from_address, replyTo: o.reply_to ?? undefined };
}

export const getTransport = (): MessageTransport => new MockTransport();
export const liveSendStatus = () => ({ requested: liveSendRequested(), allowlistSize: allow().length, hasKey: !!process.env.RESEND_API_KEY });
