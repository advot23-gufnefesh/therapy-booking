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
  if (h >= 5 && h < 12) return L("בוקר טוב", "Good morning");
  if (h >= 12 && h < 17) return L("צהריים טובים", "Good afternoon");
  return L("ערב טוב", "Good evening");
}

// welcome: the name to greet instead of the time of day; card: "in" | "leaving" | "gone"
function AuthLayout({ children, welcome, card = "in", onHome }) {
  const wrap = useRef(null);
  const [ripples, setRipples] = useState([]);
  const ripple = (x, y) => {
    if (motionOff()) return;
    const id = Math.random();
    setRipples((l) => [...l.slice(-5), { id, x, y }]);
    setTimeout(() => setRipples((l) => l.filter((i) => i.id !== id)), 1900);
  };
  const fromCenter = () => {
    const c = wrap.current.querySelector(".water-center");
    ripple(c.offsetLeft, c.offsetTop);
  };
  useEffect(() => { if (welcome) fromCenter(); }, [welcome]);
  const touch = (e) => {
    if (e.target.closest(".auth-card, a, button")) return;
    const r = wrap.current.getBoundingClientRect(), z = r.width / wrap.current.offsetWidth || 1;
    ripple((e.clientX - r.left) / z, (e.clientY - r.top) / z);
  };
  const fieldFocus = (e) => {
    if (e.target.matches("input")) fromCenter();
  };
  return (
    <div className={`auth-wrap${card === "gone" ? " welcoming" : ""}`} ref={wrap} onPointerDown={touch} onFocus={fieldFocus}>
      <Water ripples={ripples} />
      <header className="auth-top">
        <a className="auth-logo" href="#/" onClick={onHome}>
          <img src={LOGO_SRC} alt={L("אדוות - ארגון משפחות הפצועים, לדף הפתיחה", "Advot, back to the start")} />
        </a>
        <LangSwitch />
      </header>
      <main className="auth-main" id="main" tabIndex={-1}>
        <div className="auth-hello" aria-live="polite">
          {welcome
            ? <h1 key="welcome" className="auth-welcome">{greeting()}, <bdi>{welcome}</bdi></h1>
            : <>
                <h1>{greeting()}{L(", טוב שבאת", ", and welcome")}</h1>
                <p>{L("כאן קובעים את הפגישה השבועית שלך: בוחרים שעה שנוחה לך, משלמים, ומקבלים אישור למייל.",
                  "Book your weekly session here: choose a time that suits you, pay, and get a confirmation by email.")}</p>
              </>}
        </div>
        {card !== "gone" && <div className={`auth-card${card === "leaving" ? " leaving" : ""}`}>{children}</div>}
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
  if (name === "code") return v.replace(/\D/g, "").length === 6 ? "" : "NEED_CODE";
  return "";
}
// server answers that belong to one specific field
const FIELD_OF = { INVALID_PHONE: "phone", PHONE_EXISTS: "phone", INVALID_EMAIL: "email", EMAIL_EXISTS: "email", WRONG_CODE: "code" };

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

const Names = ({ bad, first, last }) => (
  <div className="row-2">
    <Field name="first" label={L("שם פרטי", "First name")} bad={bad} defaultValue={first} autoComplete="given-name" maxLength={50} />
    <Field name="last" label={L("שם משפחה", "Last name")} bad={bad} defaultValue={last} autoComplete="family-name" maxLength={50} />
  </div>
);
const Phone = ({ bad, hint, value }) => (
  <Field name="phone" label={L("מספר טלפון", "Phone number")} bad={bad} hint={hint} defaultValue={value} type="tel" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="050-0000000" maxLength={16} />
);

const PrivacyNote = () => (
  <p className="auth-private">{L("הפרטים האישיים שלך חסויים ואינם גלויים לאף אדם מלבד למנהל המערכת.", "Your personal details are confidential and not visible to anyone except the system administrator.")}</p>
);

// Sign-in in three moments: name → the card leaves and the client is welcomed by name → phone number.
// The name is not checked on its own: only name + phone together are sent, so nobody can probe who is registered.
export function Login() {
  useTitle(L("התחברות", "Sign in"));
  const [name, setName] = useState({ first: "", last: "" });
  const [step, setStep] = useState("name");   // name | leaving | welcome | phone
  const [returned, setReturned] = useState(false);

  useEffect(() => {
    if (step !== "leaving" && step !== "welcome") return;
    const still = motionOff();
    const t = setTimeout(() => setStep(step === "leaving" ? "welcome" : "phone"), step === "leaving" ? (still ? 0 : 320) : (still ? 700 : 1700));
    return () => clearTimeout(t);
  }, [step]);

  // the logo: start over from an empty name step
  const restart = () => {
    if (step === "name") return;
    setName({ first: "", last: "" }); setReturned(true); setStep("name");
  };

  const greeted = step === "welcome" || step === "phone";
  return (
    <AuthLayout welcome={greeted ? `${name.first} ${name.last}` : ""} onHome={restart} card={step === "leaving" ? "leaving" : step === "welcome" ? "gone" : "in"}>
      {step === "phone"
        ? <PhoneStep name={name} onBack={() => { setReturned(true); setStep("name"); }} />
        : <NameStep name={name} focus={returned} onNext={(n) => { setName(n); setStep("leaving"); }} />}
    </AuthLayout>
  );
}

const clean = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

function NameStep({ name, focus, onNext }) {
  const { bad, submit, form } = useSubmit(["first", "last"], (fd) => onNext({ first: clean(fd.get("first")), last: clean(fd.get("last")) }));
  useEffect(() => { if (focus) form.current?.elements.first.focus(); }, []);
  return (
    <form className="auth-form" onSubmit={submit} ref={form} noValidate>
      <h2 className="solo">{L("כניסה לאזור האישי", "Sign in")}</h2>
      <Names bad={bad} first={name.first} last={name.last} />
      <button className="btn btn-block">{L("המשך", "Continue")}</button>
      <p className="auth-switch">{L("עדיין לא רשומים?", "Not registered yet?")} <a href="#/register">{L("להרשמה", "Register")}</a></p>
      <PrivacyNote />
    </form>
  );
}

function PhoneStep({ name, onBack }) {
  const { busy, error, bad, submit, form } = useSubmit(["phone"], (fd) =>
    callAuth({ action: "login", first_name: name.first, last_name: name.last, phone: fd.get("phone") }));
  useEffect(() => { form.current?.elements.phone.focus(); }, []);
  return (
    <form className="auth-form" onSubmit={submit} ref={form} noValidate>
      <h2>{L("אימות מספר הטלפון", "Verify your phone number")}</h2>
      <p className="lead">{L("הקלידו את מספר הטלפון שאיתו נרשמתם.", "Enter the phone number you registered with.")}</p>
      {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{errText(error)}</div>}
      <Phone bad={bad} />
      <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : L("כניסה", "Sign in")}</button>
      <button type="button" className="btn btn-quiet btn-block" style={{ marginTop: 8 }} onClick={onBack} disabled={busy}>{L("חזרה לתיקון השם", "Go back and change the name")}</button>
      <PrivacyNote />
    </form>
  );
}

// Registration in two moments: the details → a code sent to the email address.
// The account is created only once the code is right, so the address surely belongs to whoever registers.
export function Register() {
  useTitle(L("הרשמה", "Register"));
  const opened = useRef(Date.now());
  const [details, setDetails] = useState(null);
  const [codeId, setCodeId] = useState("");      // set = the code step is showing
  const [returned, setReturned] = useState(false);
  const requestCode = async (d) => {
    const r = await callAuth({ action: "register", ...d, form_ms: Date.now() - opened.current });
    setDetails(d); setCodeId(r.code_id);
  };
  return (
    <AuthLayout>
      {codeId
        ? <CodeStep details={details} codeId={codeId} onResend={() => requestCode(details)} onBack={() => { setReturned(true); setCodeId(""); }} />
        : <DetailsStep details={details} focus={returned} onSend={requestCode} />}
    </AuthLayout>
  );
}

function DetailsStep({ details, focus, onSend }) {
  const { busy, error, bad, submit, form } = useSubmit(["first", "last", "email", "phone"], (fd) =>
    onSend({ first_name: clean(fd.get("first")), last_name: clean(fd.get("last")), phone: fd.get("phone"), email: clean(fd.get("email")), website: fd.get("website") ?? "" }));
  useEffect(() => { if (focus) form.current?.elements.email.focus(); }, []);
  return (
    <form className="auth-form" onSubmit={submit} ref={form} noValidate>
      <h2>{L("הרשמה", "Register")}</h2>
      <p className="lead">{L("פעם אחת בלבד. אחר כך מתחברים עם השם והטלפון.", "You only do this once. After that, you sign in with your name and phone number.")}</p>
      {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{errText(error)}</div>}
      <Names bad={bad} first={details?.first_name} last={details?.last_name} />
      <Field name="email" label={L("אימייל", "Email")} bad={bad} defaultValue={details?.email} hint={L("לכתובת הזו יישלח קוד אימות", "We will send a code to this address")} type="email" dir="ltr" autoComplete="email" placeholder="name@example.com" maxLength={120} />
      <Phone bad={bad} value={details?.phone} hint={L("מספר ישראלי בלבד", "Israeli numbers only")} />
      {/* trap for bots: invisible to people, left empty by them */}
      <div aria-hidden="true" className="sr-only">
        <label htmlFor="website">אתר</label><input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : L("שליחת קוד למייל", "Email me a code")}</button>
      <p className="auth-switch">{L("כבר רשומים?", "Already registered?")} <a href="#/">{L("להתחברות", "Sign in")}</a></p>
      <PrivacyNote />
    </form>
  );
}

const RESEND_WAIT = 30;   // seconds before another code can be asked for

function CodeStep({ details, codeId, onResend, onBack }) {
  const { busy, error, bad, submit, form } = useSubmit(["code"], (fd) =>
    callAuth({ action: "register_verify", ...details, code_id: codeId, code: fd.get("code") }));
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
    <form className="auth-form" onSubmit={submit} ref={form} noValidate>
      <h2>{L("אימות כתובת המייל", "Verify your email")}</h2>
      <p className="lead">{L("שלחנו קוד בן 6 ספרות אל", "We sent a 6-digit code to")} <bdi className="auth-email">{details.email}</bdi></p>
      {error && <div className="alert alert-bad" role="alert" tabIndex={-1}>{errText(error)}</div>}
      <Field name="code" label={L("הקוד מהמייל", "Code from the email")} bad={bad} hint={L("בתוקף ל-10 דקות. לא הגיע? בדקו גם בספאם.", "Valid for 10 minutes. Not there? Check your spam folder.")}
        dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={7} />
      <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : L("אישור והשלמת ההרשמה", "Confirm and finish")}</button>
      <button type="button" className="btn btn-quiet btn-block" style={{ marginTop: 8 }} onClick={again} disabled={busy || wait > 0 || resend.state === "sending"}>
        {wait > 0 ? L(`שליחת קוד חדש בעוד ${wait} שניות`, `Send a new code in ${wait} seconds`) : L("שליחת קוד חדש", "Send a new code")}</button>
      <div role="status" className="auth-resend">
        {resend.state === "sent" && L("נשלח קוד חדש. הקוד הקודם כבר לא נחוץ.", "A new code was sent. You can ignore the earlier one.")}
        {resend.state === "failed" && <span className="field-error">{errText(resend.error)}</span>}
      </div>
      <button type="button" className="btn btn-quiet btn-block" onClick={onBack} disabled={busy}>{L("חזרה לתיקון הפרטים", "Go back and change the details")}</button>
      <PrivacyNote />
    </form>
  );
}
