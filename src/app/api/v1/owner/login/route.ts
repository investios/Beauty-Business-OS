import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, audit } from "@/lib/db";
import { makeSession, SESSION_COOKIE, SESSION_TTL_S } from "@/lib/auth";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { clearLoginFailures, loginAllowed, recordLoginFailure } from "@/lib/login-throttle";
import { ownerLogin } from "@/lib/owner-login";

export async function POST(req: Request) {
  if (!rateLimit(`login:${clientIp(req)}`, 8, 15 * 60_000)) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const db = await getDb();
  const ip = clientIp(req);
  if (!(await loginAllowed(db, ip))) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const parsed = z.object({ password: z.string().min(1).max(200), salon: z.string().max(80).optional(), code: z.string().max(10).optional() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) { await recordLoginFailure(db, ip); return NextResponse.json({ error: "Wrong password" }, { status: 401 }); }
  const r = await ownerLogin(db, parsed.data);
  if (!r.ok) {
    if (r.error === "wrong_password" || r.error === "wrong_code" || r.error === "salon_unknown") await recordLoginFailure(db, ip);
    return NextResponse.json({ error: r.error }, { status: r.status });
  }
  await clearLoginFailures(db, ip);
  await audit(db, r.tenantId, "owner", "login");
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, makeSession(r.tenantId, r.epoch), { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_TTL_S });
  return res;
}
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
