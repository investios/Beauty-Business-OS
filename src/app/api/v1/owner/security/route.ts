import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, audit } from "@/lib/db";
import { ownerTenant } from "@/lib/auth";
import { confirmMfa, disableMfa, otpauthUri, revokeSessions, setOwnerPassword, startMfa } from "@/lib/owner-accounts";

/** Безопасность входа владельца. Только после входа. action: revoke (выйти везде) | password | mfa_start | mfa_confirm | mfa_off */
export async function POST(req: Request) {
  const t = await ownerTenant();
  if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = z.object({ action: z.enum(["revoke", "password", "mfa_start", "mfa_confirm", "mfa_off"]), password: z.string().max(200).optional(), code: z.string().max(10).optional() }).safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const db = await getDb(); const a = p.data;
  await audit(db, t.id, "owner", `security.${a.action}`);
  if (a.action === "revoke") { await revokeSessions(db, t.id); return NextResponse.json({ ok: true }); }
  if (a.action === "password") { try { await setOwnerPassword(db, t.id, a.password ?? ""); } catch { return NextResponse.json({ error: "Пароль не короче 12 знаков" }, { status: 400 }); } return NextResponse.json({ ok: true, reloginRequired: true }); }
  if (a.action === "mfa_start") { const s = await startMfa(db, t.id); return NextResponse.json({ ok: true, secret: s, uri: otpauthUri(s, t.slug) }); }
  if (a.action === "mfa_confirm") return (await confirmMfa(db, t.id, a.code ?? "")) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Код не подошёл" }, { status: 400 });
  await disableMfa(db, t.id); return NextResponse.json({ ok: true });
}
