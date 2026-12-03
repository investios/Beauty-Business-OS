"use client";
import { useState } from "react";
export default function Login() {
  const [pw, setPw] = useState(""); const [salon, setSalon] = useState(""); const [code, setCode] = useState(""); const [needSalon, setNeedSalon] = useState(false); const [needCode, setNeedCode] = useState(false); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const r = await fetch("/api/v1/owner/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw, salon: salon || undefined, code: code || undefined }) });
    const j = await r.clone().json().catch(() => ({} as { error?: string }));
    if (r.ok) location.href = "/owner/today";
    else {
      if (j.error === "salon_required") setNeedSalon(true);
      if (j.error === "code_required" || j.error === "wrong_code") setNeedCode(true);
      setErr(r.status === 429 ? "Слишком много попыток, подождите 15 минут" : j.error === "salon_required" ? "Укажите салон" : j.error === "code_required" ? "Введите код из приложения" : j.error === "wrong_code" ? "Код не подошёл" : j.error === "salon_unknown" ? "Такого салона нет" : "Неверный пароль"); setBusy(false);
    }
  }
  return (
    <div className="page"><div className="wrap narrow">
      <h1 style={{ fontSize: 44, marginBottom: 20 }}>Кабинет мастера</h1>
      <form className="panel" onSubmit={go}>
        {needSalon && <div className="field"><label htmlFor="salon">Салон (короткое имя)</label><input id="salon" autoComplete="username" required value={salon} onChange={(e) => setSalon(e.target.value)} /></div>}
        <div className="field"><label htmlFor="pw">Пароль</label><input id="pw" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        {needCode && <div className="field"><label htmlFor="code">Код из приложения</label><input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} /></div>}
        {err && <p className="msg-error" role="alert">{err}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>Войти</button>
      </form>
    </div></div>
  );
}
