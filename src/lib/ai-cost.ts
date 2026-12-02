import { uuid, nowIso, rows, type Db } from "./db";

/** Цена за 1 млн токенов в долларах: [вход, выход]. Это опубликованные тарифы на момент написания; точные цифры проверяйте на platform.openai.com/usage.
 *  Неизвестная модель считается по тарифу gpt-4.1-mini, в отчёте помечается как оценка. */
export const PRICES: Record<string, [number, number]> = {
  "gpt-4.1-mini": [0.4, 1.6], "gpt-4.1": [2, 8], "gpt-4.1-nano": [0.1, 0.4], "gpt-4o-mini": [0.15, 0.6], "gpt-4o": [2.5, 10],
  "claude-sonnet-5-5": [3, 15], "claude-haiku-5-5": [1, 5], "claude-opus-5-5": [5, 25],
};
const FALLBACK: [number, number] = [0.4, 1.6];
export const priceKnown = (model: string) => !!PRICES[model];

/** Стоимость вызова в миллионных долях доллара (целое число, без ошибок округления). */
export function costMicro(model: string, tokensIn: number, tokensOut: number): number {
  const [pi, po] = PRICES[model] ?? FALLBACK;
  return Math.round(tokensIn * pi + tokensOut * po); // токены × ($ за 1 млн) = микродоллары
}

export type Usage = { provider: string; model: string; tokensIn: number; tokensOut: number };

export async function recordUsage(db: Db, p: { tenantId: string; conversationId?: string | null; source: "dialog" | "eval"; usage: Usage | null }) {
  const u = p.usage; if (!u) return;
  try {
    await db.run("INSERT INTO ai_usage(id,tenant_id,conversation_id,at,source,provider,model,tokens_in,tokens_out,cost_usd_micro) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
      [uuid(), p.tenantId, p.conversationId ?? null, nowIso(), p.source, u.provider, u.model, u.tokensIn, u.tokensOut, costMicro(u.model, u.tokensIn, u.tokensOut)]);
  } catch { /* учёт не должен ломать ответ клиенту */ }
}

export type UsageRow = { at: string; conversation_id: string | null; source: string; provider: string; model: string; tokens_in: number; tokens_out: number; cost_usd_micro: number };
export async function usageSummary(db: Db, tenantId: string, days: number) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  let list: UsageRow[] = [];
  try { list = await rows<UsageRow>(db, "SELECT at,conversation_id,source,provider,model,tokens_in,tokens_out,cost_usd_micro FROM ai_usage WHERE tenant_id=?1 AND at>=?2 ORDER BY at", [tenantId, since]); } catch { /* таблицы ещё нет */ }
  const byDay: Record<string, { calls: number; micro: number }> = {}, byMonth: Record<string, { calls: number; micro: number; dialogs: Set<string> }> = {}, byModel: Record<string, { calls: number; tin: number; tout: number; micro: number }> = {};
  const dialogs = new Set<string>(); let micro = 0, tin = 0, tout = 0, estimated = false;
  for (const r of list) {
    micro += r.cost_usd_micro; tin += r.tokens_in; tout += r.tokens_out;
    if (!priceKnown(r.model)) estimated = true;
    const d = r.at.slice(0, 10), m = r.at.slice(0, 7);
    (byDay[d] ??= { calls: 0, micro: 0 }).calls++; byDay[d].micro += r.cost_usd_micro;
    const bm = (byMonth[m] ??= { calls: 0, micro: 0, dialogs: new Set() }); bm.calls++; bm.micro += r.cost_usd_micro; if (r.conversation_id) { bm.dialogs.add(r.conversation_id); dialogs.add(r.conversation_id); }
    const k = `${r.provider}:${r.model}`; const bk = (byModel[k] ??= { calls: 0, tin: 0, tout: 0, micro: 0 }); bk.calls++; bk.tin += r.tokens_in; bk.tout += r.tokens_out; bk.micro += r.cost_usd_micro;
  }
  return { calls: list.length, dialogs: dialogs.size, micro, tin, tout, estimated, byDay, byMonth, byModel, list };
}
export const usd = (micro: number) => `$${(micro / 1e6).toFixed(micro < 1e5 ? 4 : 2)}`;

export function usageCsv(list: UsageRow[]): string {
  const head = "at,conversation_id,source,provider,model,tokens_in,tokens_out,cost_usd";
  return "﻿" + [head, ...list.map((r) => [r.at, r.conversation_id ?? "", r.source, r.provider, r.model, r.tokens_in, r.tokens_out, (r.cost_usd_micro / 1e6).toFixed(6)].join(","))].join("\n");
}
