import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { ownerTenant } from "@/lib/auth";
import { eraseClient, exportClientData } from "@/lib/privacy";

/** GET: выгрузка всех данных клиента (JSON). POST {confirm:true}: удаление с обезличиванием. Только владелец своего салона. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = await ownerTenant(); if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const d = await exportClientData(await getDb(), t.id, (await params).id);
  return d ? new NextResponse(JSON.stringify(d, null, 2), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": "attachment; filename=client-data.json", "cache-control": "no-store" } }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const t = await ownerTenant(); if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!z.object({ confirm: z.literal(true) }).safeParse(await req.json().catch(() => null)).success) return NextResponse.json({ error: "Нужно подтверждение" }, { status: 400 });
  const r = await eraseClient(await getDb(), t.id, (await params).id);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
