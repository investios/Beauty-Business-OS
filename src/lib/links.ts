/** Длинные ссылки в сообщениях не показываем: в письме это кнопка, в Telegram кнопка под текстом.
 *  Простой текст (для почтовых программ без HTML) остаётся с адресом как запасной вариант. */
export type Link = { label: string; url: string };
export type Extracted = { text: string; links: Link[]; html: string };

type Loc = "ru" | "en" | "uk";
const detect = (s: string): Loc => (/[іїєґІЇЄҐ]/.test(s) ? "uk" : /[а-яё]/i.test(s) ? "ru" : "en");
const L: Record<string, Record<Loc, string>> = {
  manage: { ru: "Перенести или отменить", en: "Reschedule or cancel", uk: "Перенести або скасувати" },
  ref: { ru: "Моя ссылка для друзей", en: "My link for friends", uk: "Моє посилання для друзів" },
  open: { ru: "Открыть", en: "Open", uk: "Відкрити" },
};
const labelByUrl = (u: string, loc: Loc): string | null => /\/manage\//.test(u) ? L.manage[loc] : /[?&]ref=/.test(u) ? L.ref[loc] : null;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const URL_RE = /https?:\/\/[^\s<>"')]+/g;

export function extractLinks(body: string): Extracted {
  const loc = detect(body), links: Link[] = [], tl: string[] = [], hl: string[] = [];
  for (const line of body.split("\n")) {
    const found = line.match(URL_RE);
    if (!found) { tl.push(line); hl.push(esc(line)); continue; }
    let rest = line, htmlLine = "";
    for (const u of found) {
      const i = rest.indexOf(u), lead = rest.slice(0, i).replace(/[\s:–-]+$/, "").trim();
      rest = rest.slice(i + u.length);
      const label = labelByUrl(u, loc) ?? (lead && lead.length <= 40 ? lead : L.open[loc]);
      if (!links.some((l) => l.url === u)) links.push({ label, url: u });
      htmlLine += (lead && lead.length > 40 ? esc(lead) + "<br>" : "") + `<a href="${esc(u)}" style="display:inline-block;background:#1f1f1f;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;margin:4px 0">${esc(label)}</a>`;
      if (lead && lead.length > 40) tl.push(lead);
    }
    const tail = rest.trim();
    if (tail) { tl.push(tail); htmlLine += " " + esc(tail); }
    hl.push(htmlLine);
  }
  const text = tl.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.55;color:#222">${hl.join("<br>").replace(/(<br>){3,}/g, "<br><br>")}</div>`;
  return { text, links, html };
}
