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
