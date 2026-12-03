import { signValue, safeEqual } from "./auth";
import { suppress, normContact } from "./suppression";
import { SITE_URL } from "./seo";
import type { Db } from "./db";

/** Ссылка отписки в письмах (R0-06): подписанный токен без срока, чтобы отписаться можно было и из старого письма. */
export function makeUnsubToken(tenantId: string, contact: string): string {
  const body = Buffer.from(JSON.stringify({ t: tenantId, c: normContact(contact) })).toString("base64url");
  return `${body}.${signValue("unsub:" + body)}`;
}
export function readUnsubToken(token: string): { tenantId: string; contact: string } | null {
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, signValue("unsub:" + body))) return null;
  try { const p = JSON.parse(Buffer.from(body, "base64url").toString()); return typeof p.t === "string" && typeof p.c === "string" ? { tenantId: p.t, contact: p.c } : null; } catch { return null; }
}
export const unsubscribeUrl = (tenantId: string, contact: string) => `${SITE_URL}/api/v1/public/unsubscribe?token=${makeUnsubToken(tenantId, contact)}`;
/** Отписка от маркетинга (предложений); служебные письма о записи это не отключает. */
export async function applyUnsubscribe(db: Db, token: string): Promise<boolean> {
  const t = readUnsubToken(token); if (!t) return false;
  await suppress(db, t.tenantId, t.contact, "unsubscribe", "marketing");
  return true;
}
export const UNSUB_FOOTER: Record<"ru" | "en" | "uk", string> = {
  ru: "Не хотите получать такие предложения? Отписаться одним нажатием: ", en: "Don't want offers like this? Unsubscribe in one tap: ", uk: "Не хочете отримувати такі пропозиції? Відписатися одним дотиком: ",
};
