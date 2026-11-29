"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { platformAuthorized } from "@/lib/auth";
import { auditStmt, getDb } from "@/lib/db";
import { EVAL_BATCH, EVAL_CASES, runEvalBatch } from "@/lib/consultant-eval";
import { listTenants, logAccess } from "@/lib/platform";

/** Прогон части вопросов на настоящей модели: только для владельца платформы. */
export async function runConsultantEval(fd: FormData) {
  if (!(await platformAuthorized())) throw new Error("unauthorized");
  const db = await getDb();
  const t = (await listTenants(db)).find((x) => x.id === String(fd.get("t") ?? ""));
  if (!t) throw new Error("tenant");
  const batch = Math.max(0, Math.min(Math.ceil(EVAL_CASES.length / EVAL_BATCH) - 1, Number(fd.get("batch")) || 0));
  await logAccess(db, t.id, "platform.eval", `batch${batch + 1}`);
  await runEvalBatch(db, t.id, batch);
  revalidatePath("/platform");
  redirect(`/platform?t=${t.id}&tab=eval&days=${Math.min(365, Number(fd.get("days")) || 90)}&m=ran${batch + 1}`);
}

/** Настройка почты салона. Только владелец платформы. Включение «боевой» отправки остаётся закрытым общими замками (флаг, ключ, список тестовых адресов). */
export async function saveOutboundAction(fd: FormData) {
  if (!(await platformAuthorized())) throw new Error("unauthorized");
  const db = await getDb();
  const t = (await listTenants(db)).find((x) => x.id === String(fd.get("t") ?? ""));
  if (!t) throw new Error("tenant");
  const mail = (k: string) => { const v = String(fd.get(k) ?? "").trim().toLowerCase(); return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v) ? v : null; };
  const from = mail("from_address"), reply = mail("reply_to"), inbound = mail("inbound_address");
  const live = fd.get("email_live") === "on" && !!from ? 1 : 0;
  await db.batch([
    { sql: "INSERT INTO tenant_outbound(tenant_id,email_live,from_address,reply_to,inbound_address,updated_at) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(tenant_id) DO UPDATE SET email_live=?2,from_address=?3,reply_to=?4,inbound_address=?5,updated_at=?6", params: [t.id, live, from, reply, inbound, new Date().toISOString()] },
    auditStmt(t.id, "platform", "outbound.settings", t.id, { email_live: live, from, reply, inbound }),
  ]);
  revalidatePath("/platform");
  redirect(`/platform?t=${t.id}&tab=settings`);
}
