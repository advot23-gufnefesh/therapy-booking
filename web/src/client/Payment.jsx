import React, { useEffect, useState } from "react";
import { paymentLink, verifyPayment } from "../lib.js";
import { L } from "../prefs.js";
import { Spinner } from "../ctx.jsx";
import { HOLD_MS } from "./config.js";
import { dayFull, rpc } from "./api.js";
import { CloseButton, Dial, HeldFor, Rings, Sheet, useCountdown, WaLink, What } from "./ui.jsx";
import { Actions } from "./Treatments.jsx";

// chosen but not paid yet: this is the whole screen, without a calendar
export function Pending({ b, profile, onCancel, onPaid, onGone }) {
  const left = useCountdown(b.payment_expires_at);
  // the server keeps the time two minutes longer, for a payment made at the last moment
  useEffect(() => {
    if (left > 0) return;
    const t = setInterval(onGone, 15_000);
    return () => clearInterval(t);
  }, [left > 0, onGone]);
  return (
    <section className="pending" aria-labelledby="pending-title">
      <div className="dial-box"><Rings k={b.booking_id} flat={1} from={1} className="round" /><Dial b={b} part={left / HOLD_MS} /></div>
      <h1 id="pending-title">{left > 0 ? L("הטיפול מחכה לתשלום", "Your treatment is waiting for payment") : L("הזמן לתשלום הסתיים", "The time to pay has ended")}</h1>
      <p>{dayFull(b.starts_at)}<br /><What b={b} /></p>
      {left > 0 ? <>
        <HeldFor left={left} />
        <a className="btn btn-main btn-block" href={paymentLink(b.booking_id, profile)}>{L("מעבר לתשלום", "Continue to payment")}</a>
      </> : <p className="sub">{L("אם כבר שילמת, אפשר לבדוק עכשיו. אם לא, השעה תתפנה בעוד רגע.", "If you already paid, check now. If not, the time will be released in a moment.")}</p>}
      <div className="acts">
        <button type="button" className="btn btn-line" onClick={onPaid}>{L("כבר שילמתי", "I already paid")}</button>
        <button type="button" className="btn btn-line" onClick={() => onCancel(b)}>{L("ביטול", "Cancel")}</button>
      </div>
    </section>
  );
}

// checks with the server (which asks Peach) until the payment is confirmed, for up to two minutes
export function PaymentCheck({ id, profile, onClose }) {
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
      {b && <Dial b={b} part={1} done />}
      <h2>{L("הטיפול נקבע", "Your treatment is booked")}</h2>
      {b && <p>{dayFull(b.starts_at)}<br /><What b={b} /></p>}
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
      {(state === "waiting" || state === "error") && again}
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}
