import { auditStmt, one, type Db } from "./db";

/** Очистка тестовых данных салона: всё, что создали клиенты и общение с ними.
 *  Остаётся: услуги, мастер, расписание, правила, знания ИИ, библиотека, настройки, почта салона, журнал действий.
 *  Порядок важен: сначала зависимые таблицы. Выполняется одной пачкой (всё или ничего). */
export const CLIENT_TABLES_BY_TENANT = [
  "ai_pending_actions", "conversation_state", "handoffs", "lifecycle_messages", "message_events", "message_decision", "notifications", "complaints", "reviews",
  "client_notes", "client_state", "client_status_history", "consents", "loyalty_ledger", "referrals", "referral_codes", "vip_requests", "vip_status", "waitlist",
  "inbound_emails", "suppressions", "jobs", "daily_briefs", "consultant_eval",
] as const;
export const KEPT = ["services", "staff", "availability_rules", "schedule_settings", "schedule_exceptions", "policies", "knowledge_articles", "tenant_profile", "tenant_outbound", "automations", "service_rebook", "service_rules", "audit_events"] as const;

const stmts = (t: string) => [
  { sql: "DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE tenant_id=?1)", params: [t] },
  { sql: "DELETE FROM appointment_terms WHERE appointment_id IN (SELECT id FROM appointments WHERE tenant_id=?1)", params: [t] },
  // зависимые от записей и клиентов
  ...(["ai_pending_actions", "conversation_state", "handoffs", "lifecycle_messages", "message_events", "message_decision", "notifications", "complaints", "reviews"] as const).map((x) => ({ sql: `DELETE FROM ${x} WHERE tenant_id=?1`, params: [t] })),
  { sql: "DELETE FROM conversations WHERE tenant_id=?1", params: [t] },
  { sql: "DELETE FROM appointments WHERE tenant_id=?1", params: [t] },
  ...(["client_notes", "client_state", "client_status_history", "consents", "loyalty_ledger", "referrals", "referral_codes", "vip_requests", "vip_status", "waitlist"] as const).map((x) => ({ sql: `DELETE FROM ${x} WHERE tenant_id=?1`, params: [t] })),
  { sql: "DELETE FROM clients WHERE tenant_id=?1", params: [t] },
  ...(["inbound_emails", "suppressions", "jobs", "daily_briefs", "consultant_eval"] as const).map((x) => ({ sql: `DELETE FROM ${x} WHERE tenant_id=?1`, params: [t] })),
];

export async function countClientData(db: Db, tenantId: string) {
  const n = async (sql: string) => (await one<{ n: number }>(db, sql, [tenantId]).catch(() => null))?.n ?? 0;
  return {
    clients: await n("SELECT count(*) n FROM clients WHERE tenant_id=?1"),
    appointments: await n("SELECT count(*) n FROM appointments WHERE tenant_id=?1"),
    conversations: await n("SELECT count(*) n FROM conversations WHERE tenant_id=?1"),
    emails: (await n("SELECT count(*) n FROM inbound_emails WHERE tenant_id=?1")) + (await n("SELECT count(*) n FROM lifecycle_messages WHERE tenant_id=?1")),
  };
}

export async function resetClientData(db: Db, tenantId: string, actor: string) {
  const before = await countClientData(db, tenantId);
  await db.batch([...stmts(tenantId), auditStmt(tenantId, actor, "reset.client_data", tenantId, before)]);
  return before;
}
