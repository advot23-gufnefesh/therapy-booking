import React, { useEffect, useRef, useState } from "react";
import { callAuth, errText } from "../lib.js";
import { LOGO_SRC, Spinner, useTitle } from "../ctx.jsx";

function AuthLayout({ children }) {
  return (
    <div className="auth-wrap">
      <aside className="auth-art">
        <div className="auth-logo"><img src={LOGO_SRC} alt="אדוות - ארגון משפחות הפצועים" /></div>
        <div>
          <h1>הזמן שלך, בקצב שלך.</h1>
          <p>קובעים פגישה שבועית בכמה לחיצות, מקבלים אישור למייל, ורואים בדיוק כמה זמן נשאר עד הפגישה הבאה.</p>
        </div>
        <p className="art-foot small">הפרטים שלך נשמרים באופן פרטי ואינם גלויים לאף מטופל אחר.</p>
      </aside>
      <main className="auth-panel" id="main" tabIndex={-1}>{children}</main>
    </div>
  );
}

// what is wrong with one field, in words ("" = fine)
const IL_PHONE = /^(0|972)(5\d{8}|[23489]\d{7}|7[2-9]\d{7})$/;
function fieldProblem(name, value) {
  const v = String(value ?? "").trim();
  if (name === "first") return v ? "" : "יש למלא שם פרטי.";
  if (name === "last") return v ? "" : "יש למלא שם משפחה.";
  if (name === "email") return !v ? "יש למלא כתובת אימייל." : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "כתובת האימייל אינה תקינה. לדוגמה: name@example.com";
  if (name === "phone") return !v ? "יש למלא מספר טלפון." : IL_PHONE.test(v.replace(/\D/g, "")) ? "" : "יש להזין מספר טלפון ישראלי תקין, לדוגמה 050-1234567.";
  return "";
}
// server answers that belong to one specific field
const FIELD_OF = { INVALID_PHONE: "phone", PHONE_EXISTS: "phone", INVALID_EMAIL: "email", EMAIL_EXISTS: "email" };

function useSubmit(fields, fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bad, setBad] = useState({});
  const form = useRef(null);
  // after a failed submit, move to the first field with a problem, or to the general message
  useEffect(() => {
    if (busy) return;
    const first = fields.find((f) => bad[f]);
    if (first) form.current?.elements[first]?.focus();
    else if (error) form.current?.querySelector(".alert")?.focus();
  }, [bad, error, busy]);
  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const problems = Object.fromEntries(fields.map((f) => [f, fieldProblem(f, fd.get(f))]).filter(([, m]) => m));
    setError(""); setBad(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    try { await fn(fd); }
    catch (err) {
      const f = FIELD_OF[err?.error];
      if (f && fields.includes(f)) setBad({ [f]: errText(err) }); else setError(errText(err));
    }
    finally { setBusy(false); }
  };
  return { busy, error, bad, submit, form };
}

function Field({ name, label, bad, hint, ...input }) {
  const msg = bad[name];
  const ids = [msg && `${name}-err`, hint && `${name}-hint`].filter(Boolean).join(" ");
  return (
    <div className="field"><label htmlFor={name}>{label}</label>
      <input className="input" id={name} name={name} required aria-invalid={msg ? true : undefined} aria-describedby={ids || undefined} {...input} />
      {hint && <span className="muted small" id={`${name}-hint`}>{hint}</span>}
      {msg && <span className="field-error" id={`${name}-err`}>{msg}</span>}
    </div>
  );
}

const Names = ({ bad }) => (
  <div className="row-2">
    <Field name="first" label="שם פרטי" bad={bad} autoComplete="given-name" maxLength={50} />
    <Field name="last" label="שם משפחה" bad={bad} autoComplete="family-name" maxLength={50} />
  </div>
);
const Phone = ({ bad, hint }) => (
  <Field name="phone" label="מספר טלפון" bad={bad} hint={hint} type="tel" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="050-0000000" maxLength={16} />
);

export function Login() {
  useTitle("התחברות");
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "phone"], (fd) =>
    callAuth({ action: "login", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone") }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} ref={form} noValidate>
        <h2>שמחים לראות אותך</h2>
        <p className="lead">התחברות עם השם ומספר הטלפון שאיתם נרשמת.</p>
        {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{error}</div>}
        <Names bad={bad} />
        <Phone bad={bad} />
        <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : "כניסה"}</button>
        <p className="auth-switch">עדיין לא רשומים? <a href="#/register">להרשמה</a></p>
      </form>
    </AuthLayout>
  );
}

export function Register() {
  useTitle("הרשמה");
  const opened = useRef(Date.now());
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "email", "phone"], (fd) =>
    callAuth({ action: "register", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone"), email: fd.get("email"),
      website: fd.get("website") ?? "", form_ms: Date.now() - opened.current }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} ref={form} noValidate>
        <h2>הרשמה</h2>
        <p className="lead">פעם אחת בלבד. אחר כך מתחברים עם השם והטלפון.</p>
        {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{error}</div>}
        <Names bad={bad} />
        <Field name="email" label="אימייל" bad={bad} type="email" dir="ltr" autoComplete="email" placeholder="name@example.com" maxLength={120} />
        <Phone bad={bad} hint="מספר ישראלי בלבד" />
        {/* trap for bots: invisible to people, left empty by them */}
        <div aria-hidden="true" className="sr-only">
          <label htmlFor="website">אתר</label><input id="website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : "יצירת חשבון"}</button>
        <p className="auth-switch">כבר רשומים? <a href="#/">להתחברות</a></p>
      </form>
    </AuthLayout>
  );
}
