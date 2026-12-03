import { NextResponse } from "next/server";
import { platformAuthorized } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { usageCsv, usageSummary } from "@/lib/ai-cost";
import { fullDump, journey, journeyCsv } from "@/lib/funnel";
import { conversationsCsv, fullReport, logAccess, transcripts } from "@/lib/platform";

export const dynamic = "force-dynamic";
/** Выгрузка для анализа: ?t=<салон>&kind=report|conversations&days=90. Только после входа владельца платформы; каждая выгрузка пишется в журнал. */
export async function GET(req: Request) {
  if (!(await platformAuthorized())) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const u = new URL(req.url);
  const t = u.searchParams.get("t") ?? "";
  const k = u.searchParams.get("kind"); const kind = k === "conversations" || k === "usage" || k === "journey" || k === "all" ? k : "report";
  const days = Math.min(365, Math.max(1, Number(u.searchParams.get("days")) || 90));
  const db = await getDb();
  const rep = await fullReport(db, t, days);
  if (!rep) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  await logAccess(db, t, "platform.export", `${kind}:${days}d`);
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === "usage") {
    const csv = usageCsv((await usageSummary(db, t, days)).list);
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${rep.tenant.slug}-ai-usage-${stamp}.csv"`, "Cache-Control": "no-store" } });
  }
  if (kind === "journey") return new NextResponse(journeyCsv(await journey(db, t, days, 50000)), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${rep.tenant.slug}-client-journey-${stamp}.csv"`, "Cache-Control": "no-store" } });
  if (kind === "all") return new NextResponse(JSON.stringify({ generatedAt: new Date().toISOString(), tenant: rep.tenant, report: rep, tables: await fullDump(db, t) }, null, 1), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${rep.tenant.slug}-all-data-${stamp}.json"`, "Cache-Control": "no-store" } });
  if (kind === "conversations") {
    const csv = conversationsCsv(await transcripts(db, t, days, 1000));
    return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${rep.tenant.slug}-conversations-${stamp}.csv"`, "Cache-Control": "no-store" } });
  }
  return new NextResponse(JSON.stringify(rep, null, 2), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${rep.tenant.slug}-full-report-${stamp}.json"`, "Cache-Control": "no-store" } });
}
