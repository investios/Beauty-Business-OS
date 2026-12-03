"use client";
import { useState } from "react";

async function call(body: Record<string, string>) {
  const r = await fetch("/api/v1/owner/security", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, j: (await r.json().catch(() => ({}))) as { error?: string; secret?: string; uri?: string; reloginRequired?: boolean } };
}
export default function SecurityPanel({ mfaOn }: { mfaOn: boolean }) {
  const [msg, setMsg] = useState(""); const [secret, setSecret] = useState(""); const [uri, setUri] = useState(""); const [code, setCode] = useState(""); const [pw, setPw] = useState(""); const [on, setOn] = useState(mfaOn);
  const done = (t: string) => setMsg(t);
  return (
    <section className="panel" aria-labelledby="sec-h">
      <h2 id="sec-h">Безопасность входа</h2>
      <p className="hint">Код из приложения (Google Authenticator, Microsoft Authenticator или любого другого) защищает кабинет, даже если пароль узнают. Статус: {on ? "включён" : "выключен"}.</p>
      {!on && !secret && <button className="btn btn-secondary" onClick={async () => { const r = await call({ action: "mfa_start" }); if (r.ok) { setSecret(r.j.secret ?? ""); setUri(r.j.uri ?? ""); } else done("Не удалось начать"); }}>Включить код из приложения</button>}
      {secret && !on && <div>
        <p>В приложении выберите «Добавить вручную» и введите ключ: <b style={{ overflowWrap: "anywhere", userSelect: "all" }}>{secret}</b></p>
        <p><a href={uri}>Открыть в приложении-аутентификаторе</a></p>
        <div className="field"><label htmlFor="mc">Код из приложения (6 цифр)</label><input id="mc" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <button className="btn btn-primary" onClick={async () => { const r = await call({ action: "mfa_confirm", code }); if (r.ok) { setOn(true); setSecret(""); done("Код включён. При следующем входе он понадобится."); } else done(r.j.error ?? "Код не подошёл"); }}>Подтвердить</button>
      </div>}
      {on && <button className="btn btn-secondary" onClick={async () => { const r = await call({ action: "mfa_off" }); if (r.ok) { setOn(false); done("Код выключен."); } }}>Выключить код из приложения</button>}
      <hr />
      <div className="field"><label htmlFor="np">Личный пароль салона (не короче 12 знаков)</label><input id="np" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
      <button className="btn btn-secondary" onClick={async () => { const r = await call({ action: "password", password: pw }); if (r.ok) { done("Пароль сохранён. Войдите заново."); setTimeout(() => { location.href = "/owner/login"; }, 1200); } else done(r.j.error ?? "Не удалось"); }}>Сменить пароль</button>
      <hr />
      <button className="btn btn-secondary" onClick={async () => { const r = await call({ action: "revoke" }); if (r.ok) { done("Все сессии закрыты. Войдите заново."); setTimeout(() => { location.href = "/owner/login"; }, 1200); } }}>Выйти со всех устройств</button>
      {msg && <p role="status" aria-live="polite" style={{ marginTop: 12 }}>{msg}</p>}
    </section>
  );
}
