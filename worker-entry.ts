// Точка входа приложения в Cloudflare: обычные запросы идут в собранное приложение (OpenNext),
// а по расписанию (раз в 15 минут) вызывается задача рассылки и фоновых процессов.
// @ts-expect-error файл создаётся при сборке (opennextjs-cloudflare build)
import handler from "./.open-next/worker.js";
// @ts-expect-error файл создаётся при сборке
export * from "./.open-next/worker.js";

type Env = { CRON_SECRET?: string } & Record<string, unknown>;
export default {
  fetch: (req: Request, env: Env, ctx: unknown) => handler.fetch(req, env, ctx),
  async scheduled(_evt: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    if (!env.CRON_SECRET) return; // без секрета запуск по расписанию выключен
    const req = new Request("https://internal/api/v1/cron/tick", { method: "POST", headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
    ctx.waitUntil(Promise.resolve(handler.fetch(req, env, ctx)).then(async (r: Response) => console.log("cron tick", r.status, (await r.text()).slice(0, 300))));
  },
};
