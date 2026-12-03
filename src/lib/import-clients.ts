import { audit, nowIso, one, rows, uuid, type Db } from "./db";
import { normContact } from "./booking";

/** R0-14: импорт клиентов из CSV. Предпросмотр без записи; дубли не сливаются сами; согласие неизвестно, пока не указано явно с доказательством;
 *  повторный импорт ничего не меняет; пакет отменяется целиком и не трогает прежних клиентов. */
export const FIELDS = ["name", "phone", "email", "language", "source", "last_visit", "service", "channel", "marketing_consent", "consent_proof", "notes"] as const;
export type Field = (typeof FIELDS)[number];
export const TEMPLATE_CSV = "name,phone,email,language,source,last_visit,service,channel,marketing_consent,consent_proof,notes\nАнна Пример,+353871110000,anna@example.com,ru,instagram,2026-09-14,Наращивание,email,yes,\"подписала форму 2026-05-02\",\n";
const SYN: Record<Field, string[]> = {
  name: ["name", "имя", "фио", "клиент", "full name", "ім'я", "імя"], phone: ["phone", "телефон", "tel", "mobile", "мобильный", "номер"], email: ["email", "e-mail", "почта", "mail", "пошта"],
  language: ["language", "lang", "язык", "мова"], source: ["source", "источник", "откуда", "джерело"], last_visit: ["last_visit", "last visit", "последний визит", "дата визита", "останній візит"],
  service: ["service", "услуга", "послуга"], channel: ["channel", "канал", "способ связи"], marketing_consent: ["marketing_consent", "consent", "согласие", "маркетинг", "згода"],
  consent_proof: ["consent_proof", "proof", "доказательство", "основание согласия"], notes: ["notes", "заметки", "комментарий", "примечание", "note"],
};

export function parseCsv(textRaw: string): string[][] {
  const text = textRaw.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const out: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some((x) => x.trim())) out.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((x) => x.trim())) out.push(row);
  return out;
}
export function autoMapping(header: string[]): Partial<Record<Field, number>> {
  const m: Partial<Record<Field, number>> = {};
  header.forEach((h, i) => { const k = h.trim().toLowerCase(); for (const f of FIELDS) if (m[f] === undefined && SYN[f].includes(k)) m[f] = i; });
  return m;
}
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
export function normPhone(p: string): string | null {
  let t = p.trim().replace(/[^\d+]/g, ""); if (t.startsWith("00")) t = "+" + t.slice(2);
  const digits = t.replace(/\D/g, ""); if (digits.length < 7 || digits.length > 15) return null;
  return t.startsWith("+") ? "+" + digits : digits;
}
const LANG: Record<string, string> = { ru: "ru", рус: "ru", russian: "ru", русский: "ru", en: "en", eng: "en", english: "en", английский: "en", uk: "uk", ua: "uk", ukrainian: "uk", украинский: "uk", українська: "uk" };
const YES = /^(yes|y|true|1|да|так|\+)$/i;
export type Clean = { name: string; contact: string; email: string; phone: string; language: string | null; source: string; lastVisit: string; service: string; channel: string; marketing: boolean; proof: string; notes: string };

export function cleanRow(get: (f: Field) => string): { ok: true; row: Clean; warn: string[] } | { ok: false; problem: string } {
  const name = get("name").replace(/\s+/g, " ").trim().slice(0, 120);
  const emailRaw = get("email").trim().toLowerCase(), phoneRaw = get("phone");
  const email = emailRaw && EMAIL.test(emailRaw) ? emailRaw : "", phone = phoneRaw ? normPhone(phoneRaw) ?? "" : "";
  if (!name) return { ok: false, problem: "нет имени" };
  if (!email && !phone) return { ok: false, problem: emailRaw || phoneRaw ? "контакт не похож на email или телефон" : "нет контакта" };
  const warn: string[] = [];
  if (emailRaw && !email) warn.push("email отброшен: неверный формат"); if (phoneRaw && !phone) warn.push("телефон отброшен: неверный формат");
  const lang = LANG[get("language").trim().toLowerCase()] ?? null;
  const lv = get("last_visit").trim(); const lastVisit = /^\d{4}-\d{2}-\d{2}$/.test(lv) ? lv : ""; if (lv && !lastVisit) warn.push("дата визита не в формате ГГГГ-ММ-ДД, не сохранена");
  const wantsMarketing = YES.test(get("marketing_consent").trim()), proof = get("consent_proof").trim().slice(0, 200);
  if (wantsMarketing && !proof) warn.push("согласие без доказательства: считается неизвестным");
  return { ok: true, warn, row: { name, contact: email || phone, email, phone, language: lang, source: get("source").trim().slice(0, 60), lastVisit, service: get("service").trim().slice(0, 80), channel: get("channel").trim().toLowerCase().slice(0, 20), marketing: wantsMarketing && !!proof, proof, notes: get("notes").trim().slice(0, 300) } };
}

export async function previewImport(db: Db, tenantId: string, csv: string, filename = "", mapping?: Partial<Record<Field, number>>) {
  const table = parseCsv(csv); if (table.length < 2) throw new Error("empty");
  if (table.length > 5001) throw new Error("too_many_rows");
  const map = mapping ?? autoMapping(table[0]);
  if (map.name === undefined || (map.email === undefined && map.phone === undefined)) return { batchId: null, mapping: map, header: table[0], error: "Не найдены колонки имени и контакта (email или телефон). Укажите соответствие колонок." as const };
  const batchId = uuid(), seen = new Set<string>(); const stmts: { sql: string; params: (string | number | null)[] }[] = [];
  let created = 0, dup = 0, bad = 0;
  for (let i = 1; i < table.length; i++) {
    const r = table[i]; const res = cleanRow((f) => (map[f] === undefined ? "" : (r[map[f]!] ?? "")));
    let status: "new" | "duplicate" | "invalid" = "new", problem = "", data = "{}";
    if (!res.ok) { status = "invalid"; problem = res.problem; data = JSON.stringify({ line: r.join(" | ").slice(0, 200) }); bad++; }
    else {
      data = JSON.stringify(res.row); problem = res.warn.join("; ");
      const keys = [res.row.email, res.row.phone].filter(Boolean).map(normContact);
      const hit = (await Promise.all(keys.map((k) => one(db, "SELECT 1 x FROM clients WHERE tenant_id=?1 AND contact_norm=?2", [tenantId, k])))).some(Boolean) || keys.some((k) => seen.has(k));
      keys.forEach((k) => seen.add(k));
      if (hit) { status = "duplicate"; problem = "уже есть в базе или в файле: проверьте вручную, автоматически не сливается"; dup++; } else created++;
    }
    stmts.push({ sql: "INSERT INTO import_rows(id,batch_id,tenant_id,line,status,data,problem) VALUES (?1,?2,?3,?4,?5,?6,?7)", params: [uuid(), batchId, tenantId, i + 1, status, data, problem] });
  }
  await db.run("INSERT INTO import_batches(id,tenant_id,filename,status,total,created_count,dup_count,invalid_count,created_at) VALUES (?1,?2,?3,'preview',?4,?5,?6,?7,?8)", [batchId, tenantId, filename.slice(0, 120), table.length - 1, created, dup, bad, nowIso()]);
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return { batchId, mapping: map, header: table[0], total: table.length - 1, created, dup, bad };
}

export async function applyImport(db: Db, tenantId: string, batchId: string): Promise<{ ok: boolean; created: number }> {
  const b = await one<{ status: string }>(db, "SELECT status FROM import_batches WHERE id=?1 AND tenant_id=?2", [batchId, tenantId]);
  if (!b || b.status !== "preview") return { ok: false, created: 0 };
  const claim = await db.run("UPDATE import_batches SET status='applied', applied_at=?3 WHERE id=?1 AND tenant_id=?2 AND status='preview'", [batchId, tenantId, nowIso()]);
  if (claim.changes !== 1) return { ok: false, created: 0 };
  const loc = (await one<{ default_locale: string }>(db, "SELECT default_locale FROM tenants WHERE id=?1", [tenantId]))?.default_locale ?? "en";
  const list = await rows<{ id: string; data: string; status: string }>(db, "SELECT id,data,status FROM import_rows WHERE batch_id=?1 AND tenant_id=?2 AND status='new' ORDER BY line", [batchId, tenantId]);
  let created = 0;
  for (const r of list) {
    const d = JSON.parse(r.data) as Clean; const norm = normContact(d.contact), now = nowIso();
    if (await one(db, "SELECT 1 x FROM clients WHERE tenant_id=?1 AND contact_norm=?2", [tenantId, norm])) { await db.run("UPDATE import_rows SET status='duplicate', problem='появился в базе после предпросмотра' WHERE id=?1", [r.id]); continue; }
    const cid = uuid();
    const st = [
      { sql: "INSERT INTO clients(id,tenant_id,name,contact,contact_norm,preferred_locale,created_from,notes,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)", params: [cid, tenantId, d.name, d.contact, norm, d.language ?? loc, JSON.stringify({ import: batchId, source: d.source, last_visit: d.lastVisit, service: d.service, channel: d.channel, other_contact: d.email && d.phone ? d.phone : "" }), d.notes, now] },
      { sql: "UPDATE import_rows SET status='created', client_id=?2 WHERE id=?1", params: [r.id, cid] },
      ...(d.marketing ? [{ sql: "INSERT INTO consents(id,tenant_id,client_id,purpose,channel,policy_version,granted_at) VALUES (?1,?2,?3,'marketing',?4,?5,?6)", params: [uuid(), tenantId, cid, `import:${batchId}`, `proof:${d.proof}`, now] }] : []),
    ];
    await db.batch(st); created++;
  }
  await db.run("UPDATE import_batches SET created_count=?2 WHERE id=?1", [batchId, created]);
  await audit(db, tenantId, "owner", "import.apply", batchId, { created });
  return { ok: true, created };
}

/** Отмена пакета: удаляются только клиенты, созданные этим пакетом и ещё не имеющие записей. Остальных не трогаем. */
export async function undoImport(db: Db, tenantId: string, batchId: string): Promise<{ ok: boolean; removed: number; kept: number }> {
  const b = await one<{ status: string }>(db, "SELECT status FROM import_batches WHERE id=?1 AND tenant_id=?2", [batchId, tenantId]);
  if (!b || b.status !== "applied") return { ok: false, removed: 0, kept: 0 };
  const list = await rows<{ id: string; client_id: string }>(db, "SELECT id,client_id FROM import_rows WHERE batch_id=?1 AND tenant_id=?2 AND status='created'", [batchId, tenantId]);
  let removed = 0, kept = 0;
  for (const r of list) {
    const used = await one(db, "SELECT 1 x FROM appointments WHERE client_id=?1 LIMIT 1", [r.client_id]);
    if (used) { kept++; continue; }
    for (const t of ["consents", "client_state", "client_status_history", "client_notes", "referral_codes", "loyalty_ledger", "channel_identities"]) await db.run(`DELETE FROM ${t} WHERE client_id=?1`, [r.client_id]).catch(() => {});
    await db.run("DELETE FROM clients WHERE id=?1 AND tenant_id=?2", [r.client_id, tenantId]);
    await db.run("UPDATE import_rows SET status='undone' WHERE id=?1", [r.id]); removed++;
  }
  await db.run("UPDATE import_batches SET status='undone', undone_at=?2 WHERE id=?1", [batchId, nowIso()]);
  await audit(db, tenantId, "owner", "import.undo", batchId, { removed, kept });
  return { ok: true, removed, kept };
}
export async function importProblemsCsv(db: Db, tenantId: string, batchId: string): Promise<string> {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const list = await rows<{ line: number; status: string; problem: string; data: string }>(db, "SELECT line,status,problem,data FROM import_rows WHERE batch_id=?1 AND tenant_id=?2 AND (status IN ('invalid','duplicate') OR problem<>'') ORDER BY line", [batchId, tenantId]);
  return "line,status,problem,data\n" + list.map((r) => [r.line, r.status, q(r.problem), q(r.data)].join(",")).join("\n");
}
