import { rollbackBonusesForRefund } from "./loyalty";
import { audit, nowIso, one, rows, uuid, type Db } from "./db";

export type PayState = "unpaid" | "partial" | "paid" | "refunded" | "partly_refunded";
export type PaySummary = { paid: number; refunded: number; net: number; state: PayState };
export class PaymentError extends Error { constructor(public code: "not_found" | "invalid" | "exceeds_paid", m: string) { super(m); } }

export async function paymentSummary(db: Db, tenantId: string, appointmentId: string, price?: number): Promise<PaySummary> {
  const r = await rows<{ kind: string; s: number }>(db, "SELECT kind,SUM(amount_cents) s FROM payments WHERE tenant_id=?1 AND appointment_id=?2 GROUP BY kind", [tenantId, appointmentId]).catch(() => []);
  const paid = r.find((x) => x.kind === "paid")?.s ?? 0, refunded = r.find((x) => x.kind === "refund")?.s ?? 0, net = paid - refunded;
  const state: PayState = paid === 0 ? "unpaid" : refunded >= paid ? "refunded" : refunded > 0 ? "partly_refunded" : price && paid < price ? "partial" : "paid";
  return { paid, refunded, net, state };
}
/** Записать оплату или возврат. Повтор с тем же idem_key не создаёт дубль. Возврат не может превышать оплаченное. Статус визита не меняется. */
export async function recordPayment(db: Db, p: { tenantId: string; appointmentId: string; kind: "paid" | "refund"; amountCents: number; method?: "cash" | "card" | "transfer" | "other"; note?: string; idemKey?: string; by?: string }) {
  if (!Number.isInteger(p.amountCents) || p.amountCents <= 0 || p.amountCents > 10_000_00) throw new PaymentError("invalid", "amount");
  const a = await one(db, "SELECT 1 x FROM appointments WHERE id=?1 AND tenant_id=?2", [p.appointmentId, p.tenantId]);
  if (!a) throw new PaymentError("not_found", "appointment");
  if (p.idemKey) { const prev = await one<{ id: string }>(db, "SELECT id FROM payments WHERE tenant_id=?1 AND idem_key=?2", [p.tenantId, p.idemKey]); if (prev) return { id: prev.id, duplicate: true }; }
  if (p.kind === "refund") { const s = await paymentSummary(db, p.tenantId, p.appointmentId); if (p.amountCents > s.net) throw new PaymentError("exceeds_paid", "refund exceeds paid"); }
  const id = uuid();
  await db.run("INSERT INTO payments(id,tenant_id,appointment_id,kind,amount_cents,method,note,idem_key,recorded_by,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
    [id, p.tenantId, p.appointmentId, p.kind, p.amountCents, p.method ?? "other", (p.note ?? "").slice(0, 300), p.idemKey ?? null, p.by ?? "owner", nowIso()]);
  await audit(db, p.tenantId, p.by ?? "owner", `payment.${p.kind}`, p.appointmentId, { cents: p.amountCents });
  if (p.kind === "refund" && (await paymentSummary(db, p.tenantId, p.appointmentId)).state === "refunded") await rollbackBonusesForRefund(db, p.tenantId, p.appointmentId);
  return { id, duplicate: false };
}
export const listPayments = (db: Db, tenantId: string, appointmentId: string) => rows<{ id: string; kind: string; amount_cents: number; method: string; note: string; created_at: string }>(db, "SELECT id,kind,amount_cents,method,note,created_at FROM payments WHERE tenant_id=?1 AND appointment_id=?2 ORDER BY created_at", [tenantId, appointmentId]).catch(() => []);
export const PAY_LABEL: Record<PayState, string> = { unpaid: "не оплачено", partial: "оплачено частично", paid: "оплачено", refunded: "возвращено полностью", partly_refunded: "возвращено частично" };
