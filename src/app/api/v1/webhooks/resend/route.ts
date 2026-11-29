import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { fetchReceivedBody, handleEvent, verifySignature } from "@/lib/resend-webhook";

export const dynamic = "force-dynamic";
/** Приём событий Resend (доставлено, отказ, жалоба, входящее письмо). Без верной подписи отвечает 401 и ничего не делает. */
export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const raw = await req.text();
  const ok = await verifySignature(secret, { id: req.headers.get("svix-id"), ts: req.headers.get("svix-timestamp"), sig: req.headers.get("svix-signature") }, raw);
  if (!ok) return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  let evt; try { evt = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad_json" }, { status: 400 }); }
  const r = await handleEvent(await getDb(), req.headers.get("svix-id")!, evt, fetchReceivedBody);
  return NextResponse.json({ ok: true, result: r });
}
