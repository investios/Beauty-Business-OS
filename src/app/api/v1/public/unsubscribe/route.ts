import { getDb } from "@/lib/db";
import { applyUnsubscribe, readUnsubToken } from "@/lib/unsubscribe";

const page = (title: string, body: string) => new Response(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:12vh auto;padding:0 1rem;color:#2b2b2b}button{font:inherit;padding:.8rem 1.4rem;border:0;border-radius:.6rem;background:#2b2b2b;color:#fff}</style></head><body><h1>${title}</h1>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** GET только показывает кнопку: почтовые сканеры открывают ссылки сами и не должны отписывать людей. */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!readUnsubToken(token)) return page("Ссылка не подошла", "<p>Ссылка устарела или повреждена. Напишите нам, и мы отпишем вас вручную.</p>");
  return page("Отписаться от предложений", `<p>Мы перестанем присылать предложения. Письма о вашей записи будут приходить как раньше.</p><form method="post" action="?token=${encodeURIComponent(token)}"><button type="submit">Отписаться</button></form>`);
}
/** POST: нажатие кнопки и «одно нажатие» из почтового клиента (List-Unsubscribe-Post). */
export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const ok = await applyUnsubscribe(await getDb(), token);
  return ok ? page("Готово", "<p>Вы отписаны от предложений. Письма о записи продолжат приходить.</p>") : page("Ссылка не подошла", "<p>Ссылка устарела или повреждена.</p>");
}
