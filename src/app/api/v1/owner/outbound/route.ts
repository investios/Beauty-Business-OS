import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, audit, one } from "@/lib/db";
import { ownerTenant } from "@/lib/auth";
import { setTenantPaused } from "@/lib/outbound-gate";

/** Аварийная пауза всех исходящих сообщений салона (R0-04). GET: состояние. POST {paused, reason?}. */
export async function GET() {
  const t = await ownerTenant();
  if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const c = await one<{ paused: number; reason: string | null }>(await getDb(), "SELECT paused,reason FROM outbound_controls WHERE tenant_id=?1", [t.id]).catch(() => null);
  return NextResponse.json({ paused: !!c?.paused, reason: c?.reason ?? null });
}
export async function POST(req: Request) {
  const t = await ownerTenant();
  if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = z.object({ paused: z.boolean(), reason: z.string().max(200).optional() }).safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const db = await getDb();
  await setTenantPaused(db, t.id, p.data.paused, p.data.reason ?? "", new Date().toISOString());
  await audit(db, t.id, "owner", p.data.paused ? "outbound.pause" : "outbound.resume");
  return NextResponse.json({ ok: true, paused: p.data.paused });
}
