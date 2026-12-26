import React, { useEffect, useRef, useState } from "react";
import { L, motionOff } from "../prefs.js";
import { Spinner, useTitle } from "../ctx.jsx";
import { callAuth, errText, greeting, leftBecause, clearLeft } from "./api.js";
import { Header, WaLink } from "./ui.jsx";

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

function Layout({ children }) {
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
    <div className="auth" ref={wrap} onPointerDown={touch} onFocus={fieldFocus}>
      <Water ripples={ripples} />
      <Header />
      <main className="auth-main" id="main" tabIndex={-1}>
        <div className="auth-hello">
          <h1>{greeting()}{L(", טוב שבאת", ", and welcome")}</h1>
          <p>{L("כאן קובעים את הטיפול השבועי שלך.", "This is where you book your weekly treatment.")}</p>
        </div>
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}

// what is wrong with one field, as a message code ("" = fine)
const IL_PHONE = /^(0|972)(5\d{8}|[23489]\d{7}|7[2-9]\d{7})$/;
function fieldProblem(name, value, fd) {
  const v = String(value ?? "").trim();
  if (name === "first") return v ? "" : "NEED_FIRST";
  if (name === "last") return v ? "" : "NEED_LAST";
  if (name === "email") return !v ? "NEED_EMAIL" : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? "" : "BAD_EMAIL";
  if (name === "phone") return !v ? "NEED_PHONE" : IL_PHONE.test(v.replace(/\D/g, "")) ? "" : "INVALID_PHONE";
  if (name === "code") return v.replace(/\D/g, "").length === 6 ? "" : "NEED_CODE";
  if (name === "password") return value ? "" : "NEED_PASSWORD";
  if (name === "new_password") return String(value ?? "").length >= 8 ? "" : "BAD_PASSWORD";
  if (name === "confirm_password") return !value ? "NEED_CONFIRM" : value === fd.get("new_password") ? "" : "PASSWORD_MISMATCH";
  return "";
}
// server answers that belong to one specific field
const FIELD_OF = { INVALID_PHONE: "phone", PHONE_EXISTS: "phone", INVALID_EMAIL: "email", EMAIL_EXISTS: "email", WRONG_CODE: "code",
  BAD_PASSWORD: "new_password", WEAK_PASSWORD: "new_password" };

function useSubmit(fields, fn, start = "") {
  const at = (code) => (FIELD_OF[code] && fields.includes(FIELD_OF[code]) ? { bad: { [FIELD_OF[code]]: code }, error: "" } : { bad: {}, error: code });
  const [busy, setBusy] = useState(false);
  const [{ bad, error }, setProblem] = useState(() => at(start));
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
    const problems = Object.fromEntries(fields.map((f) => [f, fieldProblem(f, fd.get(f), fd)]).filter(([, m]) => m));
    setProblem({ bad: problems, error: "" });
    if (Object.keys(problems).length) return;
    setBusy(true);
    try { await fn(fd); }
    catch (err) { setProblem(at(err?.error ?? err?.message ?? "ERROR")); }
    finally { setBusy(false); }
  };
  return { busy, error, bad, submit, form };
}

function Field({ name, label, bad, hint, children, ...input }) {
  const msg = bad[name] && errText(bad[name]);
  const ids = [msg && `${name}-err`, hint && `${name}-hint`].filter(Boolean).join(" ");
  return (
    <div className="field"><label htmlFor={name}>{label}</label>
      <div className="input-box"><input className="input" id={name} name={name} required aria-invalid={msg ? true : undefined} aria-describedby={ids || undefined} {...input} />{children}</div>
      {hint && !msg && <span className="hint" id={`${name}-hint`}>{hint}</span>}
      {msg && <span className="field-error" id={`${name}-err`}>{msg}</span>}
    </div>
  );
}

// an eye = show the password, a crossed-out eye = hide it
const Eye = ({ off }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{off && <path d="M4 20 20 4" />}
  </svg>
);
function Password({ isNew, confirm, ...p }) {
  const [show, setShow] = useState(false);
  return (
    <Field name={confirm ? "confirm_password" : isNew ? "new_password" : "password"} label={confirm ? L("אימות סיסמה", "Confirm password") : isNew ? L("סיסמה חדשה", "New password") : L("סיסמה", "Password")} dir="ltr" maxLength={72}
      type={show ? "text" : "password"} autoComplete={isNew ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false}
      hint={isNew && !confirm ? L("8 תווים לפחות", "At least 8 characters") : undefined} {...p}>
      <button type="button" className="show" aria-label={show ? L("הסתרת הסיסמה", "Hide password") : L("הצגת הסיסמה", "Show password")} onClick={() => setShow(!show)}><Eye off={show} /></button>
    </Field>
  );
}
const Email = (p) => <Field name="email" label={L("מייל", "Email")} type="email" dir="ltr" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={120} {...p} />;
const Problem = ({ error }) => (error ? <div className="alert" role="alert" tabIndex={-1}>{errText(error)}</div> : null);
const Go = ({ busy, children }) => <button className="btn btn-main btn-block" disabled={busy}>{busy ? <Spinner /> : children}</button>;
const PrivacyNote = () => (
  <p className="auth-private">{L("הפרטים שלך משמשים רק לקביעת הטיפולים ולתשלום.", "Your details are used only for booking your treatments and for payment.")} <a href="#/privacy">{L("מדיניות הפרטיות", "Privacy policy")}</a></p>
);
const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

export function Login() {
  useTitle(L("כניסה", "Sign in"));
  const [why] = useState(leftBecause);
  const { busy, error, bad, submit, form } = useSubmit(["email", "password"], async (fd) => {
    await callAuth({ action: "login", email: clean(fd.get("email")), password: fd.get("password") });
    clearLeft();
  });
  return (
    <Layout>
      <form onSubmit={submit} ref={form} noValidate>
        <h2>{L("כניסה", "Sign in")}</h2>
        {why && !error && <p className="alert alert-info" role="status">{why === "idle"
          ? L("לא הייתה פעילות במשך 24 שעות, ולכן החיבור נסגר. אפשר להיכנס שוב.", "There was no activity for 24 hours, so you were signed out. You can sign in again.")
          : L("החשבון שלך נפתח במכשיר או בחלון אחר, ולכן החיבור כאן נסגר.", "Your account was opened on another device or window, so you were signed out here.")}</p>}
        <Problem error={error} />
        <Email bad={bad} />
        <Password bad={bad} />
        <Go busy={busy}>{L("כניסה", "Sign in")}</Go>
        <p className="auth-links"><a href="#/reset">{L("שכחתי סיסמה", "Forgot password")}</a></p>
        <p className="auth-switch">{L("פעם ראשונה באתר?", "First time here?")} <a href="#/register">{L("להרשמה", "Register")}</a></p>
        <PrivacyNote />
      </form>
    </Layout>
  );
}

const RESEND_WAIT = 30;   // seconds before another code can be asked for

// The code from the email, for both registering and choosing a password.
// onCode(code, newPassword) signs in; onResend asks for another code.
function CodeStep({ title, lead, email, withPassword, submitText, onCode, onResend, onBack, backText }) {
  const { busy, error, bad, submit, form } = useSubmit(withPassword ? ["code", "new_password", "confirm_password"] : ["code"], (fd) => onCode(fd.get("code"), fd.get("new_password")));
  const [wait, setWait] = useState(RESEND_WAIT);
  const [resend, setResend] = useState({ state: "" });   // "" | sending | sent | failed
  useEffect(() => { form.current?.elements.code.focus(); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const again = async () => {
    setResend({ state: "sending" });
    try {
      await onResend();
      form.current.elements.code.value = "";
      form.current.elements.code.focus();
      setWait(RESEND_WAIT); setResend({ state: "sent" });
    } catch (e) { setResend({ state: "failed", error: e?.error ?? "ERROR" }); }
  };
  return (
    <form onSubmit={submit} ref={form} noValidate>
      <h2>{title}</h2>
      <p className="lead">{lead} <bdi className="auth-email">{email}</bdi></p>
      <Problem error={error} />
      <Field name="code" label={L("הקוד מהמייל", "Code from the email")} bad={bad} hint={L("בתוקף ל-10 דקות. לפעמים המייל מגיע לספאם.", "Valid for 10 minutes. The email may be in your spam folder.")}
        dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={7} />
      {withPassword && <><input type="hidden" name="username" autoComplete="username" value={email} readOnly /><Password isNew bad={bad} /><Password isNew confirm bad={bad} /></>}
      <Go busy={busy}>{submitText}</Go>
      <button type="button" className="btn btn-quiet btn-block" onClick={again} disabled={busy || wait > 0 || resend.state === "sending"}>
        {wait > 0 ? L(`קוד חדש, בעוד ${wait} שניות`, `New code in ${wait} seconds`) : L("שליחת קוד חדש", "Send a new code")}</button>
      <div role="status" className="auth-resend">
        {resend.state === "sent" && L("נשלח קוד חדש. הקוד הקודם כבר לא נחוץ.", "A new code was sent. You can ignore the earlier one.")}
        {resend.state === "failed" && <span className="field-error">{errText(resend.error)}</span>}
      </div>
      <button type="button" className="btn btn-quiet btn-block" onClick={onBack} disabled={busy}>{backText}</button>
    </form>
  );
}

// Registration: the details → a code sent to the email address. The account is created only once the code is right.
export function Register() {
  useTitle(L("הרשמה", "Register"));
  const opened = useRef(Date.now());
  const [d, setDetails] = useState(null);
  const [codeId, setCodeId] = useState("");      // set = the code step is showing
  const [problem, setProblem] = useState("");
  const requestCode = async (x) => {
    setDetails(x);
    const r = await callAuth({ action: "register", ...x, password: undefined, form_ms: Date.now() - opened.current });
    setProblem(""); setCodeId(r.code_id);
  };
  const back = (why = "") => { setProblem(why); setCodeId(""); };
  return (
    <Layout>
      {codeId
        ? <CodeStep title={L("קוד מהמייל", "Code from your email")} lead={L("קוד בן 6 ספרות נשלח אל", "We sent a 6-digit code to")} email={d.email} submitText={L("סיום ההרשמה", "Finish")}
            onResend={() => requestCode(d)} onBack={() => back()} backText={L("חזרה לתיקון הפרטים", "Go back and change the details")}
            onCode={async (code) => {
              try { await callAuth({ action: "register_verify", ...d, code_id: codeId, code }); }
              catch (e) { if (["PHONE_EXISTS", "WEAK_PASSWORD", "EMAIL_EXISTS"].includes(e?.error)) return back(e.error); throw e; }
            }} />
        : <DetailsStep d={d} problem={problem} onSend={requestCode} />}
    </Layout>
  );
}

function DetailsStep({ d, problem, onSend }) {
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "phone", "email", "new_password", "confirm_password"], (fd) =>
    onSend({ first_name: clean(fd.get("first")), last_name: clean(fd.get("last")), phone: fd.get("phone"), email: clean(fd.get("email")), password: fd.get("new_password"), website: fd.get("website") ?? "" }), problem);
  return (
    <form onSubmit={submit} ref={form} noValidate>
      <h2>{L("הרשמה", "Register")}</h2>
      <Problem error={error} />
      <div className="row-2">
        <Field name="first" label={L("שם פרטי", "First name")} bad={bad} defaultValue={d?.first_name} autoComplete="given-name" maxLength={50} />
        <Field name="last" label={L("שם משפחה", "Last name")} bad={bad} defaultValue={d?.last_name} autoComplete="family-name" maxLength={50} />
      </div>
      <Field name="phone" label={L("טלפון", "Phone")} bad={bad} defaultValue={d?.phone} type="tel" dir="ltr" inputMode="tel" autoComplete="tel" maxLength={16} />
      <Email bad={bad} defaultValue={d?.email} hint={L("לכתובת הזו יישלח קוד", "We will send a code to this address")} />
      <Password isNew bad={bad} label={L("סיסמה", "Password")} defaultValue={d?.password} />
      <Password isNew confirm bad={bad} defaultValue={d?.password} />
      {/* trap for bots: invisible to people, left empty by them */}
      <div aria-hidden="true" className="sr-only"><label htmlFor="website">אתר</label><input id="website" name="website" tabIndex={-1} autoComplete="off" /></div>
      <Go busy={busy}>{L("שליחת קוד למייל", "Email me a code")}</Go>
      <p className="auth-switch">{L("כבר יש לך חשבון?", "Already have an account?")} <a href="#/">{L("לכניסה", "Sign in")}</a></p>
      <PrivacyNote />
    </form>
  );
}

// Choosing a password with an emailed code. Also serves clients who registered before the site had passwords.
export function Reset() {
  const title = L("בחירת סיסמה חדשה", "Choose a new password");
  useTitle(title);
  const [email, setEmail] = useState("");
  const [codeId, setCodeId] = useState("");
  const requestCode = async (to) => {
    const r = await callAuth({ action: "reset", email: to });
    setEmail(to); setCodeId(r.code_id);
  };
  const { busy, error, bad, submit, form } = useSubmit(["email"], (fd) => requestCode(clean(fd.get("email"))));
  return (
    <Layout>
      {codeId
        ? <CodeStep title={title} lead={L("אם הכתובת רשומה אצלנו, נשלח קוד בן 6 ספרות אל", "If this address is registered, we sent a 6-digit code to")} email={email} withPassword submitText={L("שמירה וכניסה", "Save and sign in")}
            onCode={async (code, password) => { await callAuth({ action: "reset_verify", email, password, code_id: codeId, code }); clearLeft(); }}
            onResend={() => requestCode(email)} onBack={() => setCodeId("")} backText={L("חזרה לתיקון המייל", "Go back and change the email")} />
        : <form onSubmit={submit} ref={form} noValidate>
            <h2>{title}</h2>
            <p className="lead">{L("שולחים קוד למייל שאיתו נרשמת, ואז בוחרים סיסמה.", "We email a code to the address you registered with, and then you choose a password.")}</p>
            <Problem error={error} />
            <Email bad={bad} defaultValue={email} />
            <Go busy={busy}>{L("שליחת קוד למייל", "Email me a code")}</Go>
            <p className="auth-switch">{L("אין לך גישה למייל הזה?", "No access to that email?")} <WaLink>{L("עזרה בוואטסאפ", "Help on WhatsApp")}</WaLink></p>
            <p className="auth-links"><a href="#/">{L("חזרה לכניסה", "Back to sign in")}</a></p>
          </form>}
    </Layout>
  );
}
