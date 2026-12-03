import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, rows } from "@/lib/db";
import { ownerTenant } from "@/lib/auth";
import { FIELDS, applyImport, importProblemsCsv, previewImport, undoImport } from "@/lib/import-clients";

/** Импорт клиентов (R0-14). POST: preview | apply | undo. GET: список пакетов, GET ?report=ID отчёт об ошибках (CSV). */
export async function GET(req: Request) {
  const t = await ownerTenant(); if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const db = await getDb(), rep = new URL(req.url).searchParams.get("report");
  if (rep && /^[0-9a-f-]{36}$/.test(rep)) return new NextResponse(await importProblemsCsv(db, t.id, rep), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=import-problems.csv", "cache-control": "no-store" } });
  return NextResponse.json({ batches: await rows(db, "SELECT id,filename,status,total,created_count,dup_count,invalid_count,created_at FROM import_batches WHERE tenant_id=?1 ORDER BY created_at DESC LIMIT 20", [t.id]) });
}
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), csv: z.string().min(5).max(2_000_000), filename: z.string().max(120).optional(), mapping: z.record(z.enum(FIELDS), z.number().int().min(0).max(100)).optional() }),
  z.object({ action: z.literal("apply"), batchId: z.string().uuid() }),
  z.object({ action: z.literal("undo"), batchId: z.string().uuid() }),
]);
export async function POST(req: Request) {
  const t = await ownerTenant(); if (!t) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const p = body.safeParse(await req.json().catch(() => null)); if (!p.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const db = await getDb(), a = p.data;
  try {
    if (a.action === "preview") return NextResponse.json(await previewImport(db, t.id, a.csv, a.filename, a.mapping));
    if (a.action === "apply") return NextResponse.json(await applyImport(db, t.id, a.batchId));
    return NextResponse.json(await undoImport(db, t.id, a.batchId));
  } catch (e) { return NextResponse.json({ error: e instanceof Error && e.message === "too_many_rows" ? "Не больше 5000 строк за раз" : "Файл пустой или не читается" }, { status: 400 }); }
}
