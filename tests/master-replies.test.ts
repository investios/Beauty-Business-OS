import { describe, it, expect } from "vitest";
import { setup, NOW } from "./helpers";
import { handleMessage, startConversation } from "@/lib/ai";
import { masterRepliesSince, replyToHandoff } from "@/lib/master-replies";
import { setPolicy } from "@/lib/policies";

const ask = async (c: Awaited<ReturnType<typeof setup>>, id: string, text: string, tenantId = c.tenantId) =>
  handleMessage(c.db, { tenantId, conversationId: id, text, localeHint: "ru", now: NOW, llm: async () => null });

describe("вопросы мастеру и ответ клиенту", () => {
  it("ответ мастера возвращается в диалог, вопрос закрывается; чужой салон и пустой текст отклоняются", async () => {
    const c = await setup(); const { conversationId: id } = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    const r = await ask(c, id, "Болит голова после наращивания, что делать?");
    expect(r.requiresHuman).toBe(true); const hid = r.handoffId!;
    expect(await replyToHandoff(c.db, c.tenantB, hid, "чужой", "owner")).toBe(false);
    expect(await replyToHandoff(c.db, c.tenantId, hid, "   ", "owner")).toBe(false);
    expect(await replyToHandoff(c.db, c.tenantId, hid, "Приходите завтра, посмотрю", "owner")).toBe(true);
    const rep = await masterRepliesSince(c.db, c.tenantId, id, "");
    expect(rep.map((x) => x.content)).toEqual(["Приходите завтра, посмотрю"]);
    expect((await c.db.all<{ status: string }>("SELECT status FROM handoffs WHERE id=?1", [hid]))[0].status).toBe("resolved");
    expect(await masterRepliesSince(c.db, c.tenantId, id, rep[0].created_at)).toEqual([]);
    expect(await masterRepliesSince(c.db, c.tenantB, id, "")).toEqual([]);
  });
  it("в ответах клиенту нет ничего, кроме ответов мастера", async () => {
    const c = await setup(); const { conversationId: id } = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    await ask(c, id, "Сколько стоит наращивание?");
    expect(await masterRepliesSince(c.db, c.tenantId, id, "")).toEqual([]);
  });
  it("режим «мастер занят»: ИИ предупреждает только при передаче вопроса", async () => {
    const c = await setup(); await setPolicy(c.db, c.tenantId, "master_busy", 1, "owner");
    const a = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    expect((await ask(c, a.conversationId, "Хочу поговорить с мастером")).message).toMatch(/на процедуре/);
    const b = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    expect((await ask(c, b.conversationId, "Сколько стоит консультация?")).message).not.toMatch(/на процедуре/);
  });
});

import { afterEach } from "vitest";
import { deliverMasterReply } from "@/lib/master-replies";
import type { MessageTransport, TransportResult } from "@/lib/transport";
afterEach(() => { delete process.env.OUTBOUND_ALLOW_CONSENTED; delete process.env.OUTBOUND_KILL_SWITCH; });
describe("ответ мастера в Telegram (R0-17)", () => {
  const setupTg = async () => {
    const c = await setup(); const { conversationId: id } = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" });
    const r = await ask(c, id, "Болит голова после наращивания, что делать?");
    await c.db.run("INSERT INTO channel_identities(id,tenant_id,channel,external_id,conversation_id,locale,state,blocked,created_at,updated_at) VALUES ('i1',?1,'telegram','555000111',?2,'ru','{}',0,'x','x')", [c.tenantId, id]);
    return { c, id, hid: r.handoffId! };
  };
  const tx = (res: TransportResult): MessageTransport & { calls: number } => { const t = { name: "telegram", calls: 0, async send() { t.calls++; return res; } }; return t; };
  const status = async (c: Awaited<ReturnType<typeof setup>>, id: string) => (await c.db.all<{ meta: any }>("SELECT meta FROM messages WHERE conversation_id=?1 AND role='assistant' ORDER BY created_at DESC, rowid DESC", [id])).map((m) => (typeof m.meta === "string" ? JSON.parse(m.meta) : m.meta)).find((m) => m.kind === "master_reply")?.delivery;
  const lastReply = async (c: Awaited<ReturnType<typeof setup>>, id: string) => (await masterRepliesSince(c.db, c.tenantId, id, ""))[0].id;
  it("без живого Telegram: «заблокировано», а не «отправлено»; веб-диалог: «в чате»", async () => {
    const { c, id, hid } = await setupTg(); await replyToHandoff(c.db, c.tenantId, hid, "Приходите завтра", "owner");
    expect(await status(c, id)).toMatchObject({ status: "blocked", channel: "telegram" });
    const w = await startConversation(c.db, { tenantId: c.tenantId, locale: "ru" }); const r = await ask(c, w.conversationId, "Болит голова после наращивания?");
    await replyToHandoff(c.db, c.tenantId, r.handoffId!, "Ответ", "owner");
    expect(await status(c, w.conversationId)).toMatchObject({ status: "in_dialog" });
  });
  it("успех, временный сбой (повтор), постоянная ошибка, блокировка бота и аварийный выключатель", async () => {
    const { c, id, hid } = await setupTg(); process.env.OUTBOUND_ALLOW_CONSENTED = "true";
    await replyToHandoff(c.db, c.tenantId, hid, "Привет", "owner"); const mid = await lastReply(c, id);
    expect((await deliverMasterReply(c.db, c.tenantId, mid, tx({ status: "failed", transport: "telegram", error: "telegram_429" }))).status).toBe("pending");
    expect((await deliverMasterReply(c.db, c.tenantId, mid, tx({ status: "failed", transport: "telegram", error: "Bad Request: chat not found" }))).status).toBe("failed");
    process.env.OUTBOUND_KILL_SWITCH = "1";
    const t0 = tx({ status: "sent", transport: "telegram" });
    expect((await deliverMasterReply(c.db, c.tenantId, mid, t0)).status).toBe("blocked"); expect(t0.calls).toBe(0);
    delete process.env.OUTBOUND_KILL_SWITCH;
    const ok = tx({ status: "sent", transport: "telegram" });
    expect((await deliverMasterReply(c.db, c.tenantId, mid, ok)).status).toBe("sent");
    expect((await deliverMasterReply(c.db, c.tenantId, mid, ok)).status).toBe("sent"); expect(ok.calls).toBe(1); // повтор не отправляет второй раз
    expect(await status(c, id)).toMatchObject({ status: "sent" });
    await c.db.run("UPDATE channel_identities SET blocked=1"); const m2 = tx({ status: "sent", transport: "telegram" });
    await replyToHandoff(c.db, c.tenantId, (await ask(c, id, "Болит голова, что делать?")).handoffId ?? hid, "Ещё", "owner").catch(() => {});
    expect(m2.calls).toBe(0);
  });
});
