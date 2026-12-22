import React, { useEffect, useRef, useState } from "react";
import { callAuth, errText, TZ } from "../lib.js";
import { L, motionOff } from "../prefs.js";
import { LOGO_SRC, LangSwitch, Spinner, useTitle } from "../ctx.jsx";

// Advot = ripples. One drop falls when the page opens, the rings spread and come to rest;
// touching the water, or moving to a field, sends out one more ripple. Nothing loops.
const RINGS = [[70, 5], [150, 4], [250, 3], [370, 2.5], [510, 2], [670, 1.5]];

function Water({ ripples }) {
  return (
    <div className="water" aria-hidden="true">
      <div className="water-center">
        <svg className="water-rings" viewBox="-700 -250 1400 500" width="1400" height="500">
          {RINGS.map(([r, w], i) => (
            <ellipse key={r} rx={r} ry={r * .34} strokeWidth={w} style={{ animationDelay: `${.75 + i * .16}s`, "--o": .5 - i * .07 }} />
          ))}
        </svg>
        <svg className="water-drop" viewBox="0 0 24 36" width="30" height="45"><path d="M12 0C12 10 23 16 23 25a11 11 0 0 1-22 0C1 16 12 10 12 0Z" /></svg>
      </div>
      {ripples.map((r) => (
        <svg key={r.id} className="water-touch" viewBox="-200 -70 400 140" width="400" height="140" style={{ left: r.x, top: r.y }}>
          <ellipse rx="190" ry="65" /><ellipse rx="120" ry="41" />
        </svg>
      ))}
    </div>
  );
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).format(new Date()));
  if (h >= 5 && h < 12) return L("בוקר טוב, טוב שבאת", "Good morning, and welcome");
  if (h >= 12 && h < 17) return L("צהריים טובים, טוב שבאת", "Good afternoon, and welcome");
  if (h >= 17 && h < 22) return L("ערב טוב, טוב שבאת", "Good evening, and welcome");
  return L("לילה טוב, טוב שבאת", "Hello, and welcome");
}

function AuthLayout({ children }) {
  const wrap = useRef(null);
  const [ripples, setRipples] = useState([]);
  const ripple = (x, y) => {
    if (motionOff()) return;
    const id = Math.random();
    setRipples((l) => [...l.slice(-5), { id, x, y }]);
    setTimeout(() => setRipples((l) => l.filter((i) => i.id !== id)), 1900);
  };
  const touch = (e) => {
    if (e.target.closest(".auth-card, a, button")) return;
    const r = wrap.current.getBoundingClientRect(), z = r.width / wrap.current.offsetWidth || 1;
    ripple((e.clientX - r.left) / z, (e.clientY - r.top) / z);
  };
  const fieldFocus = (e) => {
    if (!e.target.matches("input")) return;
    const c = wrap.current.querySelector(".water-center");
    ripple(c.offsetLeft, c.offsetTop);
  };
  return (
    <div className="auth-wrap" ref={wrap} onPointerDown={touch} onFocus={fieldFocus}>
      <Water ripples={ripples} />
      <header className="auth-top">
        <div className="auth-logo"><img src={LOGO_SRC} alt={L("אדוות - ארגון משפחות הפצועים", "Advot")} /></div>
        <LangSwitch />
      </header>
      <main className="auth-main" id="main" tabIndex={-1}>
        <div className="auth-hello">
          <h1>{greeting()}</h1>
          <p>{L("כאן קובעים את הפגישה השבועית שלך: בוחרים שעה שנוחה לך, משלמים, ומקבלים אישור למייל.",
            "Book your weekly session here: choose a time that suits you, pay, and get a confirmation by email.")}</p>
        </div>
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}

// what is wrong with one field, as a message code ("" = fine)
const IL_PHONE = /^(0|972)(5\d{8}|[23489]\d{7}|7[2-9]\d{7})$/;
function fieldProblem(name, value) {
  const v = String(value ?? "").trim();
  if (name === "first") return v ? "" : "NEED_FIRST";
  if (name === "last") return v ? "" : "NEED_LAST";
  if (name === "email") return !v ? "NEED_EMAIL" : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "BAD_EMAIL";
  if (name === "phone") return !v ? "NEED_PHONE" : IL_PHONE.test(v.replace(/\D/g, "")) ? "" : "INVALID_PHONE";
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
      if (f && fields.includes(f)) setBad({ [f]: err.error }); else setError(err?.error ?? err?.message ?? "ERROR");
    }
    finally { setBusy(false); }
  };
  return { busy, error, bad, submit, form };
}

function Field({ name, label, bad, hint, ...input }) {
  const msg = bad[name] && errText(bad[name]);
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
    <Field name="first" label={L("שם פרטי", "First name")} bad={bad} autoComplete="given-name" maxLength={50} />
    <Field name="last" label={L("שם משפחה", "Last name")} bad={bad} autoComplete="family-name" maxLength={50} />
  </div>
);
const Phone = ({ bad, hint }) => (
  <Field name="phone" label={L("מספר טלפון", "Phone number")} bad={bad} hint={hint} type="tel" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="050-0000000" maxLength={16} />
);

export function Login() {
  useTitle(L("התחברות", "Sign in"));
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "phone"], (fd) =>
    callAuth({ action: "login", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone") }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} ref={form} noValidate>
        <h2>{L("כניסה לאזור האישי", "Sign in")}</h2>
        <p className="lead">{L("התחברות עם השם ומספר הטלפון שאיתם נרשמת.", "Use the name and phone number you registered with, spelled the same way.")}</p>
        {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{errText(error)}</div>}
        <Names bad={bad} />
        <Phone bad={bad} />
        <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : L("כניסה", "Sign in")}</button>
        <p className="auth-switch">{L("עדיין לא רשומים?", "Not registered yet?")} <a href="#/register">{L("להרשמה", "Register")}</a></p>
        <p className="auth-private">{L("הפרטים שלך פרטיים ואינם גלויים לאף מטופל אחר.", "Your details are private. No other client can see them.")}</p>
      </form>
    </AuthLayout>
  );
}

export function Register() {
  useTitle(L("הרשמה", "Register"));
  const opened = useRef(Date.now());
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "email", "phone"], (fd) =>
    callAuth({ action: "register", first_name: fd.get("first"), last_name: fd.get("last"), phone: fd.get("phone"), email: fd.get("email"),
      website: fd.get("website") ?? "", form_ms: Date.now() - opened.current }));
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={submit} ref={form} noValidate>
        <h2>{L("הרשמה", "Register")}</h2>
        <p className="lead">{L("פעם אחת בלבד. אחר כך מתחברים עם השם והטלפון.", "You only do this once. After that, you sign in with your name and phone number.")}</p>
        {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{errText(error)}</div>}
        <Names bad={bad} />
        <Field name="email" label={L("אימייל", "Email")} bad={bad} type="email" dir="ltr" autoComplete="email" placeholder="name@example.com" maxLength={120} />
        <Phone bad={bad} hint={L("מספר ישראלי בלבד", "Israeli numbers only")} />
        {/* trap for bots: invisible to people, left empty by them */}
        <div aria-hidden="true" className="sr-only">
          <label htmlFor="website">אתר</label><input id="website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : L("יצירת חשבון", "Create account")}</button>
        <p className="auth-switch">{L("כבר רשומים?", "Already registered?")} <a href="#/">{L("להתחברות", "Sign in")}</a></p>
        <p className="auth-private">{L("הפרטים שלך פרטיים ואינם גלויים לאף מטופל אחר.", "Your details are private. No other client can see them.")}</p>
      </form>
    </AuthLayout>
  );
}
