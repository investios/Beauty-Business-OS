import { createHmac, randomBytes } from "node:crypto";
import { nowIso, one, type Db } from "./db";
import { safeEqual } from "./auth";

export type Account = { tenant_id: string; session_epoch: number; password_hash: string | null; totp_secret: string | null; totp_enabled: number };
export const getAccount = async (db: Db, tenantId: string) => one<Account>(db, "SELECT * FROM owner_accounts WHERE tenant_id=?1", [tenantId]).catch(() => null);
export const getEpoch = async (db: Db, tenantId: string) => (await getAccount(db, tenantId))?.session_epoch ?? 1;
const ensure = (db: Db, tenantId: string) => db.run("INSERT OR IGNORE INTO owner_accounts(tenant_id,updated_at) VALUES (?1,?2)", [tenantId, nowIso()]);
/** «Выйти со всех устройств»: все ранее выданные сессии перестают действовать. */
export async function revokeSessions(db: Db, tenantId: string) { await ensure(db, tenantId); await db.run("UPDATE owner_accounts SET session_epoch=session_epoch+1, updated_at=?2 WHERE tenant_id=?1", [tenantId, nowIso()]); }

/* ---- пароль салона: PBKDF2-SHA256 через WebCrypto (есть и в Node, и в Cloudflare Workers) ---- */
const ITER = 100_000;
const b64 = (u: ArrayBuffer | Uint8Array) => Buffer.from(u instanceof Uint8Array ? u : new Uint8Array(u)).toString("base64url");
async function pbkdf2(pw: string, salt: Uint8Array, iter: number) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, k, 256));
}
export async function hashPassword(pw: string) { const salt = new Uint8Array(randomBytes(16)); return `pbkdf2$${ITER}$${b64(salt)}$${await pbkdf2(pw, salt, ITER)}`; }
export async function verifyPassword(pw: string, stored: string) {
  const [alg, it, s, h] = stored.split("$"); if (alg !== "pbkdf2" || !it || !s || !h) return false;
  return safeEqual(await pbkdf2(pw, new Uint8Array(Buffer.from(s, "base64url")), Number(it)), h);
}
export async function setOwnerPassword(db: Db, tenantId: string, pw: string) {
  if (pw.length < 12) throw new Error("password_too_short");
  await ensure(db, tenantId); await db.run("UPDATE owner_accounts SET password_hash=?2, updated_at=?3 WHERE tenant_id=?1", [tenantId, await hashPassword(pw), nowIso()]);
  await revokeSessions(db, tenantId);
}

/* ---- TOTP (RFC 6238): 6 цифр, шаг 30 с, допуск ±1 шаг ---- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const newTotpSecret = () => { const b = randomBytes(20); let bits = "", out = ""; for (const x of b) bits += x.toString(2).padStart(8, "0"); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; };
const b32dec = (s: string) => { let bits = ""; for (const c of s.toUpperCase().replace(/=+$/, "")) { const v = B32.indexOf(c); if (v < 0) throw new Error("bad_b32"); bits += v.toString(2).padStart(5, "0"); } const out: number[] = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
export function totpAt(secret: string, ms: number) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)));
  const h = createHmac("sha1", b32dec(secret)).update(ctr).digest(); const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}
export const verifyTotp = (secret: string, code: string, now = Date.now()) => /^\d{6}$/.test(code) && [-1, 0, 1].some((d) => safeEqual(totpAt(secret, now + d * 30000), code));
export const otpauthUri = (secret: string, label: string) => `otpauth://totp/${encodeURIComponent("Beauty OS:" + label)}?secret=${secret}&issuer=${encodeURIComponent("Beauty OS")}`;
export async function startMfa(db: Db, tenantId: string) { await ensure(db, tenantId); const s = newTotpSecret(); await db.run("UPDATE owner_accounts SET totp_secret=?2, totp_enabled=0, updated_at=?3 WHERE tenant_id=?1", [tenantId, s, nowIso()]); return s; }
export async function confirmMfa(db: Db, tenantId: string, code: string) {
  const a = await getAccount(db, tenantId); if (!a?.totp_secret || !verifyTotp(a.totp_secret, code)) return false;
  await db.run("UPDATE owner_accounts SET totp_enabled=1, updated_at=?2 WHERE tenant_id=?1", [tenantId, nowIso()]); return true;
}
export async function disableMfa(db: Db, tenantId: string) { await db.run("UPDATE owner_accounts SET totp_enabled=0, totp_secret=NULL, updated_at=?2 WHERE tenant_id=?1", [tenantId, nowIso()]); }
