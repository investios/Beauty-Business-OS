// Будильник: раз в 15 минут вызывает адрес запуска фоновых задач приложения (подтверждения, напоминания, письма после визита).
export default {
  async scheduled(_evt, env, ctx) {
    if (!env.CRON_SECRET) return;
    ctx.waitUntil(fetch(env.TICK_URL, { method: "POST", headers: { authorization: `Bearer ${env.CRON_SECRET}` } })
      .then(async (r) => console.log("tick", r.status, (await r.text()).slice(0, 200))).catch((e) => console.log("tick error", String(e))));
  },
  async fetch() { return new Response("beauty-os cron", { status: 200 }); },
};
