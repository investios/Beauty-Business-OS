import { describe, it, expect } from "vitest";
import { setup, NOW } from "./helpers";
import { costMicro, recordUsage, usageSummary, usageCsv, usd } from "@/lib/ai-cost";

describe("учёт расходов на ИИ", () => {
  it("стоимость считается по тарифу модели", () => {
    expect(costMicro("gpt-4.1-mini", 1_000_000, 0)).toBe(400_000);
    expect(costMicro("gpt-4.1-mini", 0, 1_000_000)).toBe(1_600_000);
    expect(costMicro("gpt-4.1-mini", 3000, 200)).toBe(1200 + 320);
    expect(usd(1_520)).toBe("$0.0015");
  });
  it("вызовы пишутся по салонам, суммируются по дням, месяцам и диалогам; чужой салон не виден", async () => {
    const c = await setup();
    const u = { provider: "openai", model: "gpt-4.1-mini", tokensIn: 3000, tokensOut: 200 };
    await recordUsage(c.db, { tenantId: c.tenantId, conversationId: "d1", source: "dialog", usage: u });
    await recordUsage(c.db, { tenantId: c.tenantId, conversationId: "d1", source: "dialog", usage: u });
    await recordUsage(c.db, { tenantId: c.tenantId, conversationId: "d2", source: "dialog", usage: u });
    await recordUsage(c.db, { tenantId: c.tenantB, conversationId: "x", source: "dialog", usage: u });
    await recordUsage(c.db, { tenantId: c.tenantId, source: "dialog", usage: null });
    const s = await usageSummary(c.db, c.tenantId, 30);
    expect(s.calls).toBe(3); expect(s.dialogs).toBe(2); expect(s.micro).toBe(3 * 1520);
    expect(s.tin).toBe(9000); expect(Object.keys(s.byDay)).toHaveLength(1); expect(s.estimated).toBe(false);
    expect(usageCsv(s.list).split("\n")).toHaveLength(4);
  });
  it("неизвестная модель помечается как оценка", async () => {
    const c = await setup();
    await recordUsage(c.db, { tenantId: c.tenantId, source: "dialog", usage: { provider: "openai", model: "gpt-next", tokensIn: 100, tokensOut: 10 } });
    expect((await usageSummary(c.db, c.tenantId, 30)).estimated).toBe(true);
  });
});

import { aiAllowed } from "@/lib/ai-cost";
import { handleMessage as hm, startConversation as sc } from "@/lib/ai";
import { setup as setup2, NOW as NOW2 } from "./helpers";
import { afterEach as ae } from "vitest";
ae(() => { for (const k of ["AI_DAILY_BUDGET_USD", "AI_RATE_PER_MINUTE", "AI_RATE_PER_CONVERSATION_HOUR"]) delete process.env[k]; });
describe("лимиты ИИ (R0-08)", () => {
  const put = (c: Awaited<ReturnType<typeof setup2>>, conv: string | null, micro: number, at = new Date().toISOString()) =>
    c.db.run("INSERT INTO ai_usage(id,tenant_id,conversation_id,at,source,provider,model,tokens_in,tokens_out,cost_usd_micro) VALUES (?1,?2,?3,?4,'dialog','x','m',1,1,?5)", [crypto.randomUUID(), c.tenantId, conv, at, micro]);
  it("дневной бюджет: превышение отключает модель, но клиент получает ответ", async () => {
    const c = await setup2(); process.env.AI_DAILY_BUDGET_USD = "1";
    expect((await aiAllowed(c.db, c.tenantId, null)).ok).toBe(true);
    await put(c, null, 1_500_000);
    expect(await aiAllowed(c.db, c.tenantId, null)).toEqual({ ok: false, reason: "daily_budget" });
    const { conversationId } = await sc(c.db, { tenantId: c.tenantId, locale: "ru" }); let called = false;
    const r = await hm(c.db, { tenantId: c.tenantId, conversationId, text: "Расскажи про уход", localeHint: "ru", now: NOW2, llm: async () => { called = true; return "ответ"; } });
    expect(called).toBe(false); expect(r.message.length).toBeGreaterThan(10);
    expect(r.toolResults.find((t) => t.tool === "llm")?.detail).toBe("limit:daily_budget");
  });
  it("частота: в минуту на салон и в час на диалог", async () => {
    const c = await setup2(); process.env.AI_RATE_PER_MINUTE = "2"; process.env.AI_RATE_PER_CONVERSATION_HOUR = "3";
    await put(c, "c1", 1); await put(c, "c1", 1);
    expect(await aiAllowed(c.db, c.tenantId, "c2")).toEqual({ ok: false, reason: "rate_minute" });
    const old = new Date(Date.now() - 600_000).toISOString();
    const d = await setup2(); process.env.AI_RATE_PER_MINUTE = "50";
    for (let i = 0; i < 3; i++) await put(d, "cx", 1, old);
    expect(await aiAllowed(d.db, d.tenantId, "cx")).toEqual({ ok: false, reason: "rate_conversation" });
    expect((await aiAllowed(d.db, d.tenantId, "other")).ok).toBe(true);
  });
});
