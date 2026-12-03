import { rows, type Db } from "./db";
import { getPolicies } from "./policies";
import { getClientRebook, getServiceRebook, rebookDays } from "./service-rebook";
import { render } from "./lifecycle-templates";
import { getProfile, profileVars } from "./tenant-profile";
import { SITE_URL } from "./seo";

/** R0-16: список клиентов для ручной обработки. Только показывает, кого пора позвать, и честно называет причины, почему писать нельзя.
 *  Ничего не отправляет: отправка идёт только через общий замок (согласие, стоп-лист, жалобы, тихие часы). */
export type QueueFilters = { minDaysSinceVisit?: number; status?: string; consent?: "yes" | "no"; channel?: string; complaint?: "yes" | "no"; upcoming?: "yes" | "no"; service?: string };
export type QueueRow = { clientId: string; name: string; contact: string; locale: string; lastVisit: string | null; lastService: string | null; daysSince: number | null; dueDays: number; due: boolean; status: string; hasUpcoming: boolean; marketingConsent: boolean; suppressed: boolean; openComplaint: boolean; channel: string; blockers: string[]; draft: { subject: string; body: string } };

export async function clientQueue(db: Db, tenantId: string, f: QueueFilters, nowMs = Date.now()): Promise<QueueRow[]> {
  const nowIso = new Date(nowMs).toISOString();
  const base = await rows<{ id: string; name: string; contact: string; contact_norm: string; locale: string; last_visit: string | null; last_service_id: string | null; last_service: string | Record<string, string> | null; status: string | null; channel: string | null; upcoming: number; consent: number; supp: number; complaint: number }>(db,
    `SELECT c.id,c.name,c.contact,c.contact_norm,c.preferred_locale locale,
      (SELECT MAX(a.start_at) FROM appointments a WHERE a.client_id=c.id AND a.status='completed') last_visit,
      (SELECT a.service_id FROM appointments a WHERE a.client_id=c.id AND a.status='completed' ORDER BY a.start_at DESC LIMIT 1) last_service_id,
      (SELECT s.title_i18n FROM appointments a JOIN services s ON s.id=a.service_id WHERE a.client_id=c.id AND a.status='completed' ORDER BY a.start_at DESC LIMIT 1) last_service,
      s.status status, s.preferred_channel channel,
      EXISTS(SELECT 1 FROM appointments a WHERE a.client_id=c.id AND a.status IN ('confirmed','requested') AND a.start_at>?2) upcoming,
      EXISTS(SELECT 1 FROM consents k WHERE k.client_id=c.id AND k.purpose='marketing' AND k.withdrawn_at IS NULL) consent,
      EXISTS(SELECT 1 FROM suppressions z WHERE z.tenant_id=c.tenant_id AND z.contact_norm=c.contact_norm) supp,
      EXISTS(SELECT 1 FROM complaints m WHERE m.client_id=c.id AND m.status='open') complaint
     FROM clients c LEFT JOIN client_state s ON s.client_id=c.id WHERE c.tenant_id=?1 AND c.contact_norm NOT LIKE 'erased:%' ORDER BY c.created_at LIMIT 2000`, [tenantId, nowIso]).catch(() => []);
  const pol = (await getPolicies(db, tenantId)).values, per = await getServiceRebook(db, tenantId), perClient = await getClientRebook(db, tenantId), profile = await getProfile(db, tenantId);
  const out: QueueRow[] = [];
  for (const r of base) {
    const dueDays = perClient.get(r.id) ?? rebookDays(per, r.last_service_id, pol.rebook_after_days);
    const days = r.last_visit ? Math.floor((nowMs - new Date(r.last_visit).getTime()) / 86400000) : null;
    const svc = typeof r.last_service === "string" ? (() => { try { return JSON.parse(r.last_service as string).ru ?? null; } catch { return null; } })() : r.last_service?.ru ?? null;
    const channel = r.channel ?? (r.contact.includes("@") ? "email" : r.contact.startsWith("tg:") ? "telegram" : "phone");
    const blockers: string[] = [];
    if (!r.consent) blockers.push("нет согласия на рассылки"); if (r.supp) blockers.push("в списке «не писать»"); if (r.complaint) blockers.push("открыта жалоба"); if (r.upcoming) blockers.push("уже есть будущая запись");
    if (channel === "phone") blockers.push("нет e-mail или Telegram: только звонок вручную");
    const row: QueueRow = { clientId: r.id, name: r.name, contact: r.contact, locale: r.locale, lastVisit: r.last_visit, lastService: svc, daysSince: days, dueDays, due: days !== null && days >= dueDays, status: r.status ?? "active", hasUpcoming: !!r.upcoming, marketingConsent: !!r.consent, suppressed: !!r.supp, openComplaint: !!r.complaint, channel, blockers,
      draft: render("rebook", r.locale, { name: r.name.split(" ")[0], salon: profile.studioName ?? "", service: svc ?? "", when: "", manageUrl: `${SITE_URL}/${r.locale}`, bookUrl: `${SITE_URL}/${r.locale}`, ...profileVars(profile, (r.locale === "ru" || r.locale === "uk" ? r.locale : "en") as "ru" | "en" | "uk") }, r.id) };
    out.push(row);
  }
  return out.filter((x) =>
    (f.minDaysSinceVisit === undefined || (x.daysSince !== null && x.daysSince >= f.minDaysSinceVisit)) && (!f.status || x.status === f.status) &&
    (!f.consent || (f.consent === "yes") === x.marketingConsent) && (!f.channel || x.channel === f.channel) && (!f.complaint || (f.complaint === "yes") === x.openComplaint) &&
    (!f.upcoming || (f.upcoming === "yes") === x.hasUpcoming) && (!f.service || (x.lastService ?? "").toLowerCase().includes(f.service.toLowerCase())));
}
