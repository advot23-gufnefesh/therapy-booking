import React, { useState } from "react";
import { daysUntil, fmtTime, sendCancelAlert, supabase, waLink } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, Spinner } from "../ctx.jsx";
import { CHANGE_MS } from "./config.js";
import { dayFull, dayShort, downloadIcs, endedSession, errText, googleUrl, rpc, shareText } from "./api.js";
import { CloseButton, Rings, Sheet, What, When } from "./ui.jsx";

const inDays = (d) => (d <= 0 ? L("היום", "Today") : d === 1 ? L("מחר", "Tomorrow") : d === 2 ? L("בעוד יומיים", "In 2 days") : L(`בעוד ${d} ימים`, `In ${d} days`));

// everything that can be done with one booked treatment; without act, only what keeps its details
export function Actions({ b, now, profile, act }) {
  const [calendar, setCalendar] = useState(false);
  const left = act ? new Date(b.starts_at) - now : 0;
  const canChange = left > CHANGE_MS;
  return <>
    <div className="acts">
      {canChange && <button type="button" className="btn btn-line" onClick={() => act.onMove(b)}>{L("שינוי מועד", "Change time")}</button>}
      <button type="button" className="btn btn-line" onClick={() => setCalendar(true)}>{L("הוספה ליומן", "Add to calendar")}</button>
      <a className="btn btn-line" href={waLink(profile?.phone || "", shareText(b))} target="_blank" rel="noopener noreferrer">{L("שליחה לוואטסאפ", "Send to WhatsApp")}</a>
      {canChange && <button type="button" className="btn btn-line" onClick={() => act.onCancel(b)}>{L("ביטול הטיפול", "Cancel treatment")}</button>}
      {left > 0 && !canChange && !b.absence_notified_at && <button type="button" className="btn btn-line wide" onClick={() => act.onAbsence(b)}>{L("עדכון שלא אגיע", "Tell us I can't come")}</button>}
    </div>
    {b.absence_notified_at && <p className="alert alert-info">{absenceThanks()}</p>}
    {calendar && <CalendarSheet b={b} onClose={() => setCalendar(false)} />}
  </>;
}
const absenceThanks = () => L("תודה שעדכנת. הצוות קיבל את ההודעה ויחזור אליך לגבי ההמשך.", "Thank you for telling us. The team received your message and will get back to you about what comes next.");

function CalendarSheet({ b, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <h2>{L("הוספה ליומן", "Add to calendar")}</h2>
      <div className="stack">
        <a className="btn btn-line" href={googleUrl(b)} target="_blank" rel="noopener noreferrer" onClick={onClose}>{L("יומן Google", "Google Calendar")}</a>
        <button type="button" className="btn btn-line" onClick={() => { downloadIcs(b); onClose(); }}>{L("יומן האייפון או Outlook", "iPhone calendar or Outlook")}</button>
      </div>
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}

export function Next({ b, now, profile, act }) {
  return (
    <section className="next" aria-labelledby="next-title">
      <div className="drop-box">
        <Rings k={b.booking_id + b.starts_at} flat={1} from={1} className="round" />
        <div className="drop tn"><span>{inDays(daysUntil(b.starts_at))}</span><b>{fmtTime(b.starts_at)}</b><span>{dayShort(b.starts_at)}</span></div>
      </div>
      <h1 id="next-title">{L("הטיפול הבא שלך", "Your next treatment")}</h1>
      <p className="sub"><What b={b} /></p>
      <Actions b={b} now={now} profile={profile} act={act} />
    </section>
  );
}

export function Later({ list, onOpen }) {
  if (!list.length) return null;
  return (
    <section className="later">
      <h2>{L("ואחריו", "After that")}</h2>
      <ul>{list.map((b) => (
        <li key={b.booking_id}><button type="button" className="later-row" onClick={() => onOpen(b)}>
          <span className="tn"><strong>{dayShort(b.starts_at)}</strong>, {fmtTime(b.starts_at)}</span><span className="sub"><What b={b} /></span>
        </button></li>
      ))}</ul>
    </section>
  );
}

export function DetailsSheet({ b, now, profile, act, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <h2><When b={b} /></h2>
      <p className="sub"><What b={b} /></p>
      <Actions b={b} now={now} profile={profile} act={act} />
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}

export function Past({ list }) {
  if (!list.length) return null;
  const came = { attended: L("הגעת", "Attended"), no_show: L("לא הגעת", "Missed") };
  return (
    <details className="past">
      <summary>{L("טיפולים קודמים", "Past treatments")} <span className="tn">({list.length})</span></summary>
      <ul>{list.map((b) => (
        <li key={b.booking_id}><span><span className="tn">{dayFull(b.starts_at)}, {new Date(b.starts_at).getFullYear()}</span><span className="sub"><What b={b} /></span></span>
          {came[b.attendance] && <span className="sub">{came[b.attendance]}</span>}</li>
      ))}</ul>
    </details>
  );
}

export function CancelSheet({ b, onClose, onDone }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const paid = b.status === "confirmed";
  const cancel = async () => {
    setBusy(true);
    try {
      sendCancelAlert(await rpc("cancel_booking", { p_booking_id: b.booking_id }));   // tells the organization
      notify(paid ? L("הטיפול בוטל. החזר התשלום מטופל בנפרד.", "The treatment was canceled. Your refund is handled separately.") : L("הביטול נשמר. אפשר לבחור שעה אחרת.", "Canceled. You can choose another time."));
    } catch (e) { if (endedSession(e)) return; notify(errText(e)); }
    onClose(); onDone();
  };
  return (
    <Sheet onClose={onClose} locked={busy}>
      <h2>{L("ביטול הטיפול", "Cancel treatment")}</h2>
      <p><When b={b} /><br /><What b={b} /></p>
      <p className="sub">{paid ? L("השעה תתפנה. החזר התשלום מטופל בנפרד.", "The time will be released. Your refund is handled separately.") : L("השעה תתפנה, ואפשר יהיה לבחור שעה אחרת.", "The time will be released, and you can choose another one.")}</p>
      <button type="button" className="btn btn-bad btn-block" onClick={cancel} disabled={busy}>{busy ? <Spinner /> : L("כן, לבטל את הטיפול", "Yes, cancel it")}</button>
      <CloseButton disabled={busy}>{L("לא, להשאיר אותו", "No, keep it")}</CloseButton>
    </Sheet>
  );
}

export function AbsenceSheet({ b, onClose, onDone }) {
  const [state, setState] = useState("");   // "" | busy | sent | an error
  const send = async () => {
    setState("busy");
    const { error } = await supabase.functions.invoke("cancel-alert", { body: { absence_booking_id: b.booking_id } });
    if (!error) { setState("sent"); onDone(); return; }
    const body = await error.context?.json?.().catch(() => null);
    if (!endedSession(body)) setState(String(body?.error ?? "ERROR"));
  };
  if (state === "sent") return (
    <Sheet onClose={onClose}><h2>{L("ההודעה נשלחה", "Message sent")}</h2><p>{absenceThanks()}</p><CloseButton className="btn btn-main btn-block">{L("סגירה", "Close")}</CloseButton></Sheet>
  );
  const busy = state === "busy";
  return (
    <Sheet onClose={onClose} locked={busy}>
      <h2>{L("עדכון שלא אגיע", "Tell us I can't come")}</h2>
      <p><When b={b} /><br /><What b={b} /></p>
      <p className="sub">{L("הצוות יקבל הודעה. הטיפול עצמו לא יבוטל.", "The team will get a message. The treatment itself is not canceled.")}</p>
      {state && !busy && <p className="alert" role="alert">{errText(state)}</p>}
      <button type="button" className="btn btn-main btn-block" onClick={send} disabled={busy}>{busy ? <Spinner /> : L("שליחת העדכון לצוות", "Send to the team")}</button>
      <CloseButton disabled={busy}>{L("חזרה", "Back")}</CloseButton>
    </Sheet>
  );
}
