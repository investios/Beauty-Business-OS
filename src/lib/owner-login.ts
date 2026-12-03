import { rows, type Db } from "./db";
import { ownerPassword, safeEqual } from "./auth";
import { getAccount, verifyPassword, verifyTotp } from "./owner-accounts";

export type LoginResult = { ok: true; tenantId: string; epoch: number } | { ok: false; status: 400 | 401; error: "salon_required" | "salon_unknown" | "wrong_password" | "code_required" | "wrong_code" };
/** Вход владельца (R0-03): салон выбирается явно, «первый салон» не берётся. Если салон один, его указывать не нужно.
 *  Общий пароль из секрета подходит только салону, на который он выдан (единственный салон или OWNER_TENANT_SLUG); у остальных нужен личный пароль. */
export async function ownerLogin(db: Db, input: { salon?: string; password: string; code?: string }): Promise<LoginResult> {
  const list = await rows<{ id: string; slug: string }>(db, "SELECT id,slug FROM tenants ORDER BY created_at, rowid");
  let t: { id: string; slug: string } | undefined;
  if (input.salon) { t = list.find((x) => x.slug === input.salon!.trim().toLowerCase()); if (!t) return { ok: false, status: 401, error: "salon_unknown" }; }
  else if (list.length === 1) t = list[0];
  else return { ok: false, status: 400, error: "salon_required" };
  const acc = await getAccount(db, t.id);
  let pwOk = false;
  if (acc?.password_hash) pwOk = await verifyPassword(input.password, acc.password_hash);
  else if (list.length === 1 || t.slug === process.env.OWNER_TENANT_SLUG) pwOk = safeEqual(input.password, ownerPassword());
  if (!pwOk) return { ok: false, status: 401, error: "wrong_password" };
  if (acc?.totp_enabled && acc.totp_secret) {
    if (!input.code) return { ok: false, status: 401, error: "code_required" };
    if (!verifyTotp(acc.totp_secret, input.code.trim())) return { ok: false, status: 401, error: "wrong_code" };
  }
  return { ok: true, tenantId: t.id, epoch: acc?.session_epoch ?? 1 };
}
