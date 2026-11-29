/** Транспорт исходящих сообщений. На этом этапе существует ТОЛЬКО MockTransport: он ничего не отправляет и сети не касается.
 *  Статус «simulated» никогда не равен «sent» или «delivered». Реальные транспорты (почта, SMS) будут добавлены отдельным этапом
 *  после решения владельца. Пока что никакая переменная окружения и никакой ключ не включают живую отправку. */
export type OutMessage = { tenantId: string; to: string; subject: string; body: string; kind: string; idempotencyKey: string };
export type TransportStatus = "simulated";
export interface TransportResult { status: TransportStatus; transport: string; note?: string }
export interface MessageTransport { readonly name: string; send(msg: OutMessage): Promise<TransportResult> }

export class MockTransport implements MessageTransport {
  readonly name = "mock";
  async send(_msg: OutMessage): Promise<TransportResult> { return { status: "simulated", transport: this.name }; }
}

/** Живая отправка разрешена только при двух явных разрешениях: глобальный флаг и разрешение салона.
 *  В этом релизе второе разрешение негде выдать, и реальных транспортов нет, поэтому ответ всегда «нет». */
export const LIVE_SEND_IMPLEMENTED = false;
export function liveSendRequested(): boolean { return process.env.OUTBOUND_LIVE_ENABLED === "true" || process.env.LIFECYCLE_SEND === "1"; }
export function getTransport(): MessageTransport { return new MockTransport(); }
export const liveSendStatus = () => ({ implemented: LIVE_SEND_IMPLEMENTED, requested: liveSendRequested(), effective: false as const, label: "SIMULATED, NOT_SENT" });
