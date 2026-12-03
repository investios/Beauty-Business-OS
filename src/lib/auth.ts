import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { one } from "./db";
import { getDb } from "./db";

const COOKIE = "owner_session";
const TTL_MS = 12 * 3600 * 1000;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET (>=16 chars) is required in production");
  return "dev-only-secret-change-me-0000";
}
export function ownerPassword(): string {
  const p = process.env.OWNER_PASSWORD;
  if (p) return p;
  if (process.env.NODE_ENV === "production") throw new Error("OWNER_PASSWORD is required in production");
  return "demo-owner";
}
const sign = (v: string) => createHmac("sha256", secret()).update(v).digest("base64url");
export const signValue = sign;

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function makeSession(tenantId: string, epoch = 1): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId, e: epoch, exp: Date.now() + TTL_MS })).toString("base64url");
  return `${body}.${sign(body)}`;
}
export function readSession(token: string | undefined): { tenantId: string; epoch: number } | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, sign(body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (typeof p.t !== "string" || typeof p.exp !== "number" || p.exp < Date.now()) return null;
    return { tenantId: p.t, epoch: typeof p.e === "number" ? p.e : 1 };
  } catch { return null; }
}
export const SESSION_COOKIE = COOKIE;
export const SESSION_TTL_S = TTL_MS / 1000;

/** Для страниц кабинета: возвращает салон владельца или null. Все запросы кабинета фильтруются по этому tenantId. */
export async function ownerTenant() {
  const jar = await cookies();
  const s = readSession(jar.get(COOKIE)?.value);
  if (!s) return null;
  const db = await getDb();
  const acc = await one<{ session_epoch: number }>(db, "SELECT session_epoch FROM owner_accounts WHERE tenant_id=?1", [s.tenantId]).catch(() => null);
  if ((acc?.session_epoch ?? 1) !== s.epoch) return null; // сессию отозвали («выйти везде» или смена пароля)
  return one<{ id: string; name: string; slug: string; is_demo: boolean }>(db, "SELECT id,name,slug,is_demo FROM tenants WHERE id=?1", [s.tenantId]);
}

/* ---------- Консультант: отдельный вход, отдельная кука и пароль; владелец и консультант друг к другу доступа не имеют ---------- */
export const CONSULTANT_COOKIE = "consultant_session";
/** Пароль консультанта из переменной CONSULTANT_PASSWORD. В боевой среде без неё вход выключен. */
export function consultantPassword(): string | null {
  const p = process.env.CONSULTANT_PASSWORD;
  if (p) return p;
  return process.env.NODE_ENV === "production" ? null : "demo-consultant";
}
const csign = (v: string) => createHmac("sha256", secret()).update(`consultant:${v}`).digest("base64url");
export function makeConsultantSession(tenantId: string): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId, r: "consultant", exp: Date.now() + TTL_MS })).toString("base64url");
  return `${body}.${csign(body)}`;
}
export function readConsultantSession(token: string | undefined): { tenantId: string } | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, csign(body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.r !== "consultant" || typeof p.t !== "string" || typeof p.exp !== "number" || p.exp < Date.now()) return null;
    return { tenantId: p.t };
  } catch { return null; }
}
export async function consultantTenant() {
  const jar = await cookies();
  const s = readConsultantSession(jar.get(CONSULTANT_COOKIE)?.value);
  if (!s) return null;
  return one<{ id: string; name: string }>(await getDb(), "SELECT id,name FROM tenants WHERE id=?1", [s.tenantId]);
}

/* ---------- Платформа (владелец системы): отдельный вход, отдельная кука и пароль. Видит все салоны и всё содержимое. ---------- */
export const PLATFORM_COOKIE = "platform_session";
/** Пароль из секрета PLATFORM_PASSWORD. В боевой среде без него панель выключена (404). */
export function platformPassword(): string | null {
  const p = process.env.PLATFORM_PASSWORD;
  if (p) return p;
  return process.env.NODE_ENV === "production" ? null : "demo-platform";
}
const psign = (v: string) => createHmac("sha256", secret()).update(`platform:${v}`).digest("base64url");
export function makePlatformSession(): string {
  const body = Buffer.from(JSON.stringify({ r: "platform", exp: Date.now() + TTL_MS })).toString("base64url");
  return `${body}.${psign(body)}`;
}
export function readPlatformSession(token: string | undefined): boolean {
  if (!token) return false;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, psign(body))) return false;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.r === "platform" && typeof p.exp === "number" && p.exp >= Date.now();
  } catch { return false; }
}
export async function platformAuthorized(): Promise<boolean> {
  if (!platformPassword()) return false;
  return readPlatformSession((await cookies()).get(PLATFORM_COOKIE)?.value);
}
