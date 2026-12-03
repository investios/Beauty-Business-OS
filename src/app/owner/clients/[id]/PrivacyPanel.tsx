"use client";
import { useState } from "react";
export default function PrivacyPanel({ id }: { id: string }) {
  const [step, setStep] = useState(0), [msg, setMsg] = useState("");
  return (
    <section className="panel">
      <h2>Данные клиента</h2>
      <p className="hint">Выгрузка всех данных клиента по его запросу и полное удаление (имя и контакт обезличиваются, переписка стирается, записи о визитах остаются без имени).</p>
      <div className="row">
        <a className="btn btn-secondary" href={`/api/v1/owner/clients/${id}/privacy`}>Выгрузить данные (JSON)</a>
        <button className="btn btn-secondary" onClick={async () => {
          if (step === 0) { setStep(1); return; }
          const r = await fetch(`/api/v1/owner/clients/${id}/privacy`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }) });
          setMsg(r.ok ? "Клиент удалён. Обновите страницу." : "Не удалось удалить"); setStep(0);
        }}>{step === 0 ? "Удалить клиента" : "Точно удалить? Это нельзя отменить"}</button>
      </div>
      {msg && <p role="status">{msg}</p>}
    </section>
  );
}
