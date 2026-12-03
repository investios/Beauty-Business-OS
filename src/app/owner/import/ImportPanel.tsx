"use client";
import { useState } from "react";

type Preview = { batchId: string | null; error?: string; total?: number; created?: number; dup?: number; bad?: number };
export default function ImportPanel({ template, applied = [] }: { template: string; applied?: { id: string; label: string }[] }) {
  const [csv, setCsv] = useState(""), [name, setName] = useState(""), [pv, setPv] = useState<Preview | null>(null), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const call = async (b: object) => { setBusy(true); try { const r = await fetch("/api/v1/owner/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return await r.json(); } finally { setBusy(false); } };
  return (
    <div>
      <p><a className="link-ul" href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download="clients-template.csv">Скачать шаблон файла</a></p>
      <label className="field"><span>Файл CSV</span>
        <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setName(f.name); setCsv(await f.text()); setPv(null); setMsg(""); }} /></label>
      <div className="row"><button className="btn btn-primary" disabled={!csv || busy} onClick={async () => { const r = await call({ action: "preview", csv, filename: name }); if (r.error) setMsg(r.error); else setMsg(""); setPv(r); }}>Проверить файл</button></div>
      {pv && !pv.error && pv.batchId && (
        <section className="panel" role="status">
          <p>Строк: {pv.total}. Будет создано: <strong>{pv.created}</strong>. Дубли (проверьте вручную): {pv.dup}. С ошибками: {pv.bad}.</p>
          <p className="hint">Пока вы не нажали «Импортировать», ничего не создано. Согласие на рассылки считается неизвестным, если в файле нет «yes» и доказательства.</p>
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !pv.created} onClick={async () => { const r = await call({ action: "apply", batchId: pv.batchId }); setMsg(r.ok ? `Создано клиентов: ${r.created}` : "Пакет уже применён или не найден"); setPv(null); }}>Импортировать {pv.created}</button>
            <a className="btn btn-secondary" href={`/api/v1/owner/import?report=${pv.batchId}`}>Отчёт об ошибках</a>
          </div>
        </section>
      )}
      {msg && <p role="status">{msg}</p>}
      {applied.length > 0 && <section className="panel"><h2>Отменить импорт</h2><p className="hint">Удаляются только клиенты из этого файла, у которых ещё нет записей. Прежние клиенты не затрагиваются.</p>
        {applied.map((b) => <p key={b.id}>{b.label} <button className="btn btn-secondary" disabled={busy} onClick={async () => { if (!confirmed[b.id]) { setConfirmed({ ...confirmed, [b.id]: true }); return; } const r = await call({ action: "undo", batchId: b.id }); setMsg(r.ok ? `Удалено: ${r.removed}, оставлено (есть записи): ${r.kept}` : "Нельзя отменить"); }}>{confirmed[b.id] ? "Точно отменить?" : "Отменить"}</button></p>)}</section>}
    </div>
  );
}
