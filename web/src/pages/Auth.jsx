import React, { useRef, useState } from "react";
import { callAuth, errText } from "../lib.js";
import { LOGO_SRC } from "../ctx.jsx";

function AuthLayout({ children }) {
  return (
    <div className="auth-wrap">
      <aside className="auth-art">
        <div className="auth-logo"><img src={LOGO_SRC} alt="אדוות - ארגון משפחות הפצועים" /></div>
        <div>
          <h1>הזמן שלך, בקצב שלך.</h1>
          <p>קובעים פגישה שבועית בכמה לחיצות, מקבלים אישור למייל, ורואים בדיוק כמה זמן נשאר עד הפגישה הבאה.</p>
        </div>
        <p className="art-foot small" style={{ opacity: .6 }}>הפרטים שלך נשמרים באופן פרטי ואינם גלויים לאף מטופל אחר.</p>
      </aside>
      <main className="auth-panel">{children}</main>
    </div>
  );
}

function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try { await fn(new FormData(e.currentTarget)); }
    catch (err) { setError(errText(err)); }
    finally { setBusy(false); }
  };
  return { busy, error, submit };
}

export function Login() {
  const { busy, error, submit } = useSubmit((fd) =>
    callAuth({ action: "login", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone") }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} noValidate>
        <h2>שמחים לראות אותך</h2>
        <p className="lead">התחברות עם השם ומספר הטלפון שאיתם נרשמת.</p>
        {error && <div className="alert alert-bad" role="alert">{error}</div>}
        <div className="row-2">
          <div className="field"><label htmlFor="first">שם פרטי</label>
            <input className="input" id="first" name="first" autoComplete="given-name" required maxLength={50} /></div>
          <div className="field"><label htmlFor="last">שם משפחה</label>
            <input className="input" id="last" name="last" autoComplete="family-name" required maxLength={50} /></div>
        </div>
        <div className="field"><label htmlFor="phone">מספר טלפון</label>
          <input className="input" id="phone" name="phone" type="tel" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="050-0000000" required maxLength={16} /></div>
        <button className="btn btn-block" disabled={busy}>{busy ? <span className="spinner" /> : "כניסה"}</button>
        <p className="auth-switch">עדיין לא רשומים? <a href="#/register">להרשמה</a></p>
      </form>
    </AuthLayout>
  );
}

export function Register() {
  const opened = useRef(Date.now());
  const { busy, error, submit } = useSubmit((fd) =>
    callAuth({ action: "register", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone"), email: fd.get("email"),
      website: fd.get("website") ?? "", form_ms: Date.now() - opened.current }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} noValidate>
        <h2>הרשמה</h2>
        <p className="lead">פעם אחת בלבד. אחר כך מתחברים עם השם והטלפון.</p>
        {error && <div className="alert alert-bad" role="alert">{error}</div>}
        <div className="row-2">
          <div className="field"><label htmlFor="first">שם פרטי</label>
            <input className="input" id="first" name="first" autoComplete="given-name" required maxLength={50} /></div>
          <div className="field"><label htmlFor="last">שם משפחה</label>
            <input className="input" id="last" name="last" autoComplete="family-name" required maxLength={50} /></div>
        </div>
        <div className="field"><label htmlFor="email">אימייל</label>
          <input className="input" id="email" name="email" type="email" dir="ltr" autoComplete="email" placeholder="name@example.com" required maxLength={120} /></div>
        <div className="field"><label htmlFor="phone">מספר טלפון</label>
          <input className="input" id="phone" name="phone" type="tel" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="050-0000000" required maxLength={16} />
          <span className="muted small">מספר ישראלי בלבד</span></div>
        {/* trap for bots: invisible to people, left empty by them */}
        <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
          <label htmlFor="website">אתר</label><input id="website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? <span className="spinner" /> : "יצירת חשבון"}</button>
        <p className="auth-switch">כבר רשומים? <a href="#/">להתחברות</a></p>
      </form>
    </AuthLayout>
  );
}
