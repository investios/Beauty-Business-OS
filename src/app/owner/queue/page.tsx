import OwnerShell from "@/components/OwnerShell";
import { getDb } from "@/lib/db";
import { clientQueue, type QueueFilters } from "@/lib/client-queue";
import { queueTask } from "../actions";
export const dynamic = "force-dynamic";

type SP = Record<string, string | undefined>;
export default async function Queue({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const f: QueueFilters = {
    minDaysSinceVisit: sp.days && /^\d{1,4}$/.test(sp.days) ? Number(sp.days) : undefined, status: sp.status || undefined,
    consent: sp.consent === "yes" || sp.consent === "no" ? sp.consent : undefined, channel: sp.channel || undefined,
    complaint: sp.complaint === "yes" || sp.complaint === "no" ? sp.complaint : undefined, upcoming: sp.upcoming === "yes" || sp.upcoming === "no" ? sp.upcoming : undefined, service: sp.service?.slice(0, 40) || undefined,
  };
  return (
    <OwnerShell current="clients">
      {async (t) => {
        const list = (await clientQueue(await getDb(), t.id, f)).slice(0, 100);
        const sel = (name: string, opts: [string, string][]) => <select name={name} defaultValue={sp[name] ?? ""}>{[["", "любой"], ...opts].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
        return (<>
          <p><a href="/owner/clients">← Клиенты</a></p>
          <h1>Кого позвать на повторный визит</h1>
          <p className="hint">Список только показывает, кому пора. Он ничего не отправляет: письма уходят по общим правилам (согласие, список «не писать», жалобы, тихие часы). Если писать нельзя, причина указана рядом.</p>
          {sp.m === "task" && <p className="msg-ok" role="status">Задача записана в карточку клиента</p>}
          <form method="get" className="sched-set">
            <label className="field"><span>Не были дней (не меньше)</span><input name="days" inputMode="numeric" defaultValue={sp.days ?? ""} /></label>
            <label className="field"><span>Услуга содержит</span><input name="service" defaultValue={sp.service ?? ""} /></label>
            <label className="field"><span>Согласие на рассылки</span>{sel("consent", [["yes", "есть"], ["no", "нет или неизвестно"]])}</label>
            <label className="field"><span>Будущая запись</span>{sel("upcoming", [["no", "нет"], ["yes", "есть"]])}</label>
            <label className="field"><span>Жалоба открыта</span>{sel("complaint", [["no", "нет"], ["yes", "да"]])}</label>
            <label className="field"><span>Канал</span>{sel("channel", [["email", "e-mail"], ["telegram", "Telegram"], ["phone", "только телефон"]])}</label>
            <div className="row"><button className="btn btn-primary" type="submit">Показать</button></div>
          </form>
          <p>Найдено: {list.length}</p>
          <div className="list">
            {list.map((c) => (
              <div key={c.clientId} className="item">
                <div className="top"><a href={`/owner/clients/${c.clientId}`}><strong>{c.name}</strong></a><small>{c.daysSince === null ? "визитов не было" : `${c.daysSince} дн. назад${c.due ? ", пора" : ""}`}</small></div>
                <small>{c.lastService ?? "услуга неизвестна"} · канал: {c.channel} · {c.blockers.length ? <span className="badge warn">{c.blockers.join("; ")}</span> : <span className="badge ok">можно писать по общим правилам</span>}</small>
                <details><summary>Черновик сообщения</summary><p style={{ whiteSpace: "pre-wrap" }}><strong>{c.draft.subject}</strong>{"\n"}{c.draft.body}</p></details>
                <form action={queueTask}><input type="hidden" name="id" value={c.clientId} /><button className="btn btn-secondary" type="submit">Поставить задачу</button></form>
              </div>
            ))}
          </div>
        </>);
      }}
    </OwnerShell>
  );
}
