import OwnerShell from "@/components/OwnerShell";
import { getDb } from "@/lib/db";
import { getOutbound, liveSendRequested } from "@/lib/transport";
import { listInbox, listOutbox, unreadCount } from "@/lib/mail-center";
import { KIND_LABEL, type MsgKind } from "@/lib/lifecycle-templates";
import { setInboxStatus } from "../actions";
export const dynamic = "force-dynamic";

const fmt = (iso: string) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Dublin", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const MODE: Record<string, string> = { simulated: "Только текст: не отправлялось", sent: "Отправлено", failed: "Ошибка отправки", skipped: "Пропущено" };
const DEL: Record<string, string> = { sent: "принято почтовым сервисом", delivered: "доставлено", failed: "не доставлено", suppressed: "адрес в стоп-листе", queued: "в очереди" };

export default async function MailPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams; const tab = sp.tab === "out" ? "out" : "in";
  return (
    <OwnerShell current="mail">
      {async (t) => {
        const db = await getDb();
        const [ob, unread] = await Promise.all([getOutbound(db, t.id), unreadCount(db, t.id)]);
        const live = liveSendRequested() && !!ob?.email_live;
        const inbox = tab === "in" ? await listInbox(db, t.id) : [];
        const outbox = tab === "out" ? await listOutbox(db, t.id) : [];
        return (<>
          <h1>Почта</h1>
          <p className="hint">{live ? <>Почта подключена. Адрес салона: <b>{ob?.from_address}</b>. Письма получают клиенты, которые записались сами и дали согласие. Без согласия или после отписки письмо не отправляется.</> : "Отправка писем выключена: система только формирует тексты."}</p>
          <nav aria-label="Почта" style={{ display: "flex", gap: 8, margin: "12px 0" }}>
            <a className={tab === "in" ? "btn btn-primary" : "btn"} href="/owner/mail">Входящие{unread ? ` (${unread})` : ""}</a>
            <a className={tab === "out" ? "btn btn-primary" : "btn"} href="/owner/mail?tab=out">Исходящие</a>
          </nav>
          {tab === "in" && (
            <section className="panel">
              {inbox.length === 0 ? <p className="hint">Входящих писем пока нет. Клиенты пишут на {ob?.inbound_address ?? "адрес приёма (не задан)"}.</p> : (
                <ul className="plain" style={{ display: "grid", gap: 14, listStyle: "none", padding: 0, margin: 0 }}>
                  {inbox.map((m) => (
                    <li key={m.id} style={{ borderBottom: "1px solid #0001", paddingBottom: 12 }}>
                      <b>{m.status === "new" ? "● " : ""}{m.subject || "(без темы)"}</b>
                      <div className="hint">{m.client_id ? <a href={`/owner/clients/${m.client_id}`}>{m.client_name}</a> : "Не клиент"} · {m.from_addr} · {fmt(m.received_at)}</div>
                      <p style={{ whiteSpace: "pre-wrap", margin: "8px 0" }}>{m.body_text ?? "Текст письма не получен. Тема и отправитель сохранены."}</p>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <a className="btn btn-secondary btn-sm" href={`mailto:${encodeURIComponent(m.from_addr)}?subject=${encodeURIComponent("Re: " + (m.subject ?? ""))}`}>Ответить</a>
                        {m.status !== "handled" && <form action={setInboxStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="handled" /><button className="btn btn-secondary btn-sm" type="submit">Обработано</button></form>}
                        {m.status === "new" && <form action={setInboxStatus}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="status" value="read" /><button className="btn btn-secondary btn-sm" type="submit">Прочитано</button></form>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {tab === "out" && (
            <section className="panel">
              {outbox.length === 0 ? <p className="hint">Исходящих писем пока нет. Они появятся, когда система начнёт отправлять подтверждения и напоминания.</p> : (
                <ul className="plain" style={{ display: "grid", gap: 14, listStyle: "none", padding: 0, margin: 0 }}>
                  {outbox.map((m) => (
                    <li key={m.id} style={{ borderBottom: "1px solid #0001", paddingBottom: 12 }}>
                      <b>{m.subject || KIND_LABEL[m.kind as MsgKind] || m.kind}</b>
                      <div className="hint">Кому: {m.client_name} ({m.contact}) · {fmt(m.processed_at)}</div>
                      <div>{MODE[m.mode] ?? m.mode}{m.delivery ? ` · ${DEL[m.delivery] ?? m.delivery}` : ""}</div>
                      {m.body && <details><summary>Показать текст</summary><p style={{ whiteSpace: "pre-wrap" }}>{m.body}</p></details>}
                    </li>
                  ))}
                </ul>
              )}
              <p className="hint">Здесь видны письма, которые отправляет сама система (подтверждения, напоминания, приглашения). Письма, отправленные вами из своей почты, сюда не попадают.</p>
            </section>
          )}
        </>);
      }}
    </OwnerShell>
  );
}
