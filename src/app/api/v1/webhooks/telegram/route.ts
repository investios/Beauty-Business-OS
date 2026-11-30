import { NextResponse } from "next/server";
import { getDb, one } from "@/lib/db";
import { handleUpdate, realCall, type TgUpdate } from "@/lib/telegram";

export const dynamic = "force-dynamic";
/** Приём сообщений бота Telegram. Без верного секретного заголовка отвечает 401 и ничего не делает.
 *  На ошибки внутри отвечаем 200, чтобы Telegram не засыпал повторами; каждое обновление обрабатывается один раз (по update_id). */
export async function POST(req: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET, token = process.env.TELEGRAM_BOT_TOKEN;
  if (!secret || !token) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return NextResponse.json({ error: "bad_secret" }, { status: 401 });
  let upd: TgUpdate; try { upd = await req.json(); } catch { return NextResponse.json({ error: "bad_json" }, { status: 400 }); }
  const db = await getDb();
  const t = await one<{ tenant_id: string }>(db, "SELECT tenant_id FROM tenant_telegram WHERE enabled=1 ORDER BY updated_at LIMIT 1").catch(() => null);
  if (!t) return NextResponse.json({ ok: true, result: "bot_disabled" });
  if (upd.update_id !== undefined) {
    const r = await db.run("INSERT OR IGNORE INTO webhook_events(id,provider,type,received_at) VALUES (?1,'telegram','update',?2)", [`tg:${upd.update_id}`, new Date().toISOString()]);
    if (r.changes === 0) return NextResponse.json({ ok: true, result: "duplicate" });
  }
  try { return NextResponse.json({ ok: true, result: await handleUpdate(db, t.tenant_id, upd, realCall(token)) }); }
  catch (e) { console.error("telegram update error", e instanceof Error ? e.message : e); return NextResponse.json({ ok: true, result: "error" }); }
}
