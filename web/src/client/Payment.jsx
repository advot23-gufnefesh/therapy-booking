import React, { useEffect, useRef, useState } from "react";
import { fmtTime, paymentLink, supabase, verifyPayment } from "../lib.js";
import { L } from "../prefs.js";
import { Spinner } from "../ctx.jsx";
import { HOLD_MS } from "./config.js";
import { dayFull, dayShort, endedSession, errText, hebDate, rpc } from "./api.js";
import { CloseButton, Dial, HeldFor, DropRings, Sheet, useCountdown, WaLink, What, When } from "./ui.jsx";
import { Actions } from "./Treatments.jsx";

// asks the server by itself whether the payment arrived, while the page is in view
function usePaymentWatch(id, every, onPaid) {
  const paid = useRef(onPaid); paid.current = onPaid;
  useEffect(() => {
    let alive = true, busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      const r = await verifyPayment(id).catch(() => null);
      busy = false;
      if (alive && r?.status === "confirmed") { alive = false; paid.current(); }
    };
    check();
    const t = setInterval(() => alive && check(), every);
    document.addEventListener("visibilitychange", check);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", check); };
  }, [id, every]);
}

// chosen but not paid yet: this is the whole screen, without a calendar
export function Pending({ b, profile, onCancel, onPaid, onReport, onGone }) {
  const left = useCountdown(b.payment_expires_at);
  const reported = Boolean(b.payment_reported_at);
  usePaymentWatch(b.booking_id, reported ? 60_000 : 8000, onPaid);
  // the server keeps the time two minutes longer, for a payment made at the last moment
  useEffect(() => {
    if (left > 0 && !reported) return;
    const t = setInterval(onGone, reported ? 60_000 : 15_000);
    return () => clearInterval(t);
  }, [left > 0, reported, onGone]);
  if (reported) return (
    <section className="pending" aria-labelledby="pending-title">
      <h1 id="pending-title">{L("הדיווח התקבל", "We received your report")}</h1>
      <p>{L("הצוות יבדוק את התשלום. אחרי האישור יישלח אליך מייל, והטיפול יופיע בתורים שלך.", "The team will check your payment. Once it is approved we will email you, and the treatment will appear in your bookings.")}</p>
      <div className="note reported"><strong><When b={b} /></strong><span className="sub"><What b={b} /></span>
        <span>{L("השעה שמורה לך עד", "Held for you until")} <span className="tn">{dayShort(b.payment_expires_at)}, {fmtTime(b.payment_expires_at)}</span></span></div>
      <p className="sub">{L("לשאלות", "Questions")}: <WaLink /></p>
    </section>
  );
  return (
    <section className="pending" aria-labelledby="pending-title">
      <div className="dial-box"><DropRings k={b.booking_id} /><Dial b={b} part={left / HOLD_MS} /></div>
      <h1 id="pending-title">{left > 0 ? L("הטיפול מחכה לתשלום", "Your treatment is waiting for payment") : L("הזמן לתשלום הסתיים", "The time to pay has ended")}</h1>
      <p>{dayFull(b.starts_at)}<br /><span className="heb">{hebDate(b.starts_at, true)}</span><br /><What b={b} /></p>
      {left > 0 ? <>
        <HeldFor left={left} />
        <a className="btn btn-main btn-block" href={paymentLink(b.booking_id, profile)}>{L("מעבר לתשלום", "Continue to payment")}</a>
        <p className="sub pending-auto">{L("אחרי התשלום המסך יתעדכן לבד.", "After you pay, this screen updates by itself.")}</p>
      </> : <p className="sub">{L("אנחנו בודקים אם התקבל תשלום. אם לא, השעה תתפנה בעוד רגע.", "We are checking for a payment. If there is none, the time will be released in a moment.")}</p>}
      <div className="pending-more">
        <button type="button" className="link" onClick={() => onReport(b)}>{L("שילמתי, אבל זה לא התעדכן", "I paid, but it did not update")}</button>
        <button type="button" className="link" onClick={() => onCancel(b)}>{L("ביטול", "Cancel")}</button>
      </div>
    </section>
  );
}

// a phone photo or screenshot as a small JPEG; a PDF goes as it is
const MAX_BYTES = 5 * 1024 * 1024;
async function prepare(file) {
  if (file.type === "application/pdf") { if (file.size > MAX_BYTES) throw "BAD_FILE"; return file; }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode();
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise((r) => c.toBlob(r, "image/jpeg", .85));
    if (!out || out.size > MAX_BYTES) throw "BAD_FILE";
    return out;
  } catch { throw "BAD_FILE"; } finally { URL.revokeObjectURL(url); }
}

// something went wrong with the automatic check: the client sends the payment confirmation to the team
export function ReportSheet({ b, onClose, onDone }) {
  const [file, setFile] = useState(null);     // { name, body, view }
  const [state, setState] = useState("");     // "" | busy | sent | an error
  useEffect(() => () => { if (file?.view) URL.revokeObjectURL(file.view); }, [file]);
  const busy = state === "busy";
  const pick = async (e) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    try { const body = await prepare(f); setState(""); setFile({ name: f.name, body, view: body.type === "image/jpeg" ? URL.createObjectURL(body) : null }); }
    catch { setFile(null); setState("BAD_FILE"); }
  };
  const send = async () => {
    setState("busy");
    const form = new FormData();
    form.append("booking_id", b.booking_id);
    form.append("file", file.body, file.body.type === "image/jpeg" ? "payment.jpg" : "payment.pdf");
    const { error } = await supabase.functions.invoke("payment-report", { body: form });
    if (!error) { setState("sent"); onDone(); return; }
    const body = await error.context?.json?.().catch(() => null);
    if (!endedSession(body)) setState(String(body?.error ?? "ERROR"));
  };
  if (state === "sent") return (
    <Sheet onClose={onClose}><h2>{L("הדיווח נשלח", "Report sent")}</h2>
      <p>{L("הצוות יבדוק את התשלום, והשעה נשמרת לך בינתיים.", "The team will check your payment, and your time is held meanwhile.")}</p>
      <CloseButton className="btn btn-main btn-block">{L("סגירה", "Close")}</CloseButton></Sheet>
  );
  return (
    <Sheet onClose={onClose} locked={busy}>
      <h2>{L("דיווח על תשלום", "Report a payment")}</h2>
      <p>{L("אם שילמת והטיפול לא התעדכן, אפשר לשלוח לצוות צילום מסך של אישור התשלום.", "If you paid and the treatment did not update, send the team a screenshot of the payment confirmation.")}</p>
      <label className={`pick${file ? " has" : ""}`}>
        <input type="file" accept="image/*,application/pdf" onChange={pick} disabled={busy} />
        {file?.view ? <img src={file.view} alt={L("הצילום שבחרת", "The picture you chose")} /> : file ? <strong><bdi>{file.name}</bdi></strong> : <UploadIcon />}
        <span>{file ? L("החלפת הקובץ", "Choose another file") : L("בחירת צילום מסך או PDF", "Choose a screenshot or PDF")}</span>
      </label>
      {state && !busy && <p className="alert" role="alert">{errText(state)}</p>}
      <button type="button" className="btn btn-main btn-block" onClick={send} disabled={!file || busy}>{busy ? <Spinner /> : L("שליחה לצוות", "Send to the team")}</button>
      <CloseButton disabled={busy}>{L("חזרה", "Back")}</CloseButton>
    </Sheet>
  );
}
const UploadIcon = () => <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V5M7.500 9.500 12 5l4.500 4.500M4 16v2.500A1.500 1.500 0 0 0 5.500 20h13a1.500 1.500 0 0 0 1.500-1.500V16" /></svg>;

// checks with the server (which asks Peach) until the payment is confirmed, for up to two minutes
export function PaymentCheck({ id, profile, onClose, onReport }) {
  const [state, setState] = useState("checking");   // checking | confirmed | waiting | gone | error
  const [b, setB] = useState(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true, tries = 0, t;
    const run = async () => {
      tries++;
      let r;
      try { r = await verifyPayment(id); } catch { r = { status: "error" }; }
      if (!alive) return;
      if (r.status === "confirmed") {
        const list = await rpc("my_bookings").catch(() => []);
        if (!alive) return;
        setB(list.find((x) => x.booking_id === id) ?? null);
        return setState("confirmed");
      }
      if (r.status === "not_found") return setState("gone");
      if (tries >= 30) return setState(r.status === "expired" ? "gone" : r.status === "error" ? "error" : "waiting");
      t = setTimeout(run, 4000);
    };
    run();
    return () => { alive = false; clearTimeout(t); };
  }, [id, round]);

  if (state === "confirmed") return (
    <Sheet onClose={onClose} wave={Boolean(b)}>
      {b && <Dial b={b} part={1} />}
      <h2>{L("הטיפול נקבע", "Your treatment is booked")}</h2>
      {b && <p>{dayFull(b.starts_at)}<br /><span className="heb">{hebDate(b.starts_at, true)}</span><br /><What b={b} /></p>}
      <p className="sub">{L("התשלום התקבל, ואישור נשלח אליך למייל.", "We received your payment and emailed you a confirmation.")}</p>
      {b && <Actions b={b} profile={profile} />}
      <CloseButton className="btn btn-main btn-block">{L("סיום", "Done")}</CloseButton>
    </Sheet>
  );
  const again = <button type="button" className="btn btn-main btn-block" onClick={() => { setState("checking"); setRound(round + 1); }}>{L("בדיקה נוספת", "Check again")}</button>;
  const help = <p className="sub">{L("לשאלות", "Questions")}: <WaLink /></p>;
  return (
    <Sheet onClose={onClose}>
      <div aria-live="polite">
        {state === "checking" && <><h2>{L("בודקים את התשלום", "Checking your payment")}</h2><div className="center small"><Spinner /></div><p className="sub">{L("זה לוקח בדרך כלל כמה שניות.", "This usually takes a few seconds.")}</p></>}
        {state === "waiting" && <><h2>{L("אישור התשלום עוד לא הגיע", "The payment confirmation has not arrived yet")}</h2><p>{L("אם שילמת, האישור צפוי להגיע בדקות הקרובות.", "If you paid, it should arrive in the next few minutes.")}</p>{help}</>}
        {state === "gone" && <><h2>{L("השעה כבר לא שמורה", "The time is no longer held")}</h2><p>{L("לא נמצא תשלום בזמן שהוקצה. אם שילמת, כדאי לכתוב לנו ונסדר את זה.", "No payment was found in time. If you did pay, message us and we will sort it out.")}</p>{help}</>}
        {state === "error" && <><h2>{L("לא הצלחנו לבדוק את התשלום", "We could not check the payment")}</h2><p>{L("אם שילמת, הטיפול יאושר כשהאישור יגיע. אין צורך לשלם שוב.", "If you paid, your treatment will be confirmed when the confirmation arrives. There is no need to pay again.")}</p>{help}</>}
      </div>
      {(state === "waiting" || state === "error") && <>{again}{onReport && <button type="button" className="btn btn-quiet btn-block" onClick={onReport}>{L("שליחת אישור תשלום לצוות", "Send the team your confirmation")}</button>}</>}
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}
