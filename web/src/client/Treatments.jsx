import React, { useId, useState } from "react";
import { daysUntil, fmtTime, sendCancelAlert, supabase, waLink } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, Spinner } from "../ctx.jsx";
import { CHANGE_MS } from "./config.js";
import { dayFull, dayShort, downloadIcs, endedSession, errText, googleUrl, hebDate, rpc, shareText } from "./api.js";
import { calendarIcon, CloseButton, Sheet, useClose, waIcon, What, When } from "./ui.jsx";

const inDays = (d) => (d <= 0 ? L("היום", "Today") : d === 1 ? L("מחר", "Tomorrow") : d === 2 ? L("בעוד יומיים", "In 2 days") : L(`בעוד ${d} ימים`, `In ${d} days`));

// phones: the page itself is narrow, so the calendar choice comes as a drawer
const isPhone = () => window.matchMedia("(max-width: 639px), (max-height: 500px)").matches;

// What can be done with one booked treatment, by weight: one main action, canceling beside it (narrower, only
// an outline), and two small ones as icons. Without a main action (or without act, right after booking) the two get their names back.
export function Actions({ b, now, profile, act }) {
  const inSheet = Boolean(useClose());
  const [calendar, setCalendar] = useState("");   // "" | here (opens in place) | drawer
  const id = useId();
  const left = act ? new Date(b.starts_at) - now : 0;
  const canChange = left > CHANGE_MS;
  const main = canChange ? [L("שינוי מועד", "Change time"), act.onMove]
    : left > 0 && !b.absence_notified_at ? [L("עדכון שלא אגיע", "Tell us I can't come"), act.onAbsence] : null;
  const look = main ? "btn btn-line btn-icon" : "btn btn-line";
  const name = (text) => (main ? { "aria-label": text, title: text } : {});
  const add = L("הוספה ליומן", "Add to calendar"), share = L("שליחה לוואטסאפ", "Send to WhatsApp");
  return <>
    <div className="acts">
      {main && <button type="button" className="btn btn-tone" onClick={() => main[1](b)}>{main[0]}</button>}
      {canChange && <button type="button" className="btn btn-cancel" onClick={() => act.onCancel(b)}><span>{L("ביטול", "Cancel")}<span className="more"> {L("הטיפול", "treatment")}</span></span></button>}
      <button type="button" className={look} {...name(add)} aria-expanded={calendar === "here"} aria-controls={id}
        onClick={() => setCalendar(calendar ? "" : !inSheet && isPhone() ? "drawer" : "here")}>{calendarIcon}{!main && add}</button>
      <a className={look} aria-label={share} title={share} href={waLink(profile?.phone || "", shareText(b))} target="_blank" rel="noopener noreferrer">{waIcon}{!main && L("וואטסאפ", "WhatsApp")}</a>
    </div>
    <div className={`unfold${calendar === "here" ? " open" : ""}`} id={id} role="group" aria-label={add}>
      <div>{calendar === "here" && <CalendarChoice b={b} />}</div>
    </div>
    {b.absence_notified_at && <p className="alert alert-info">{absenceThanks()}</p>}
    {calendar === "drawer" && <CalendarDrawer b={b} onClose={() => setCalendar("")} />}
  </>;
}
const absenceThanks = () => L("תודה שעדכנת. הצוות קיבל את ההודעה ויחזור אליך לגבי ההמשך.", "Thank you for telling us. The team received your message and will get back to you about what comes next.");

const CalendarChoice = ({ b, onPick }) => (
  <div className="choice">
    <a className="chip" href={googleUrl(b)} target="_blank" rel="noopener noreferrer" onClick={onPick}>{L("יומן Google", "Google Calendar")}</a>
    <button type="button" className="chip" onClick={() => { downloadIcs(b); onPick?.(); }}>{L("אייפון או Outlook", "iPhone or Outlook")}</button>
  </div>
);
function CalendarDrawer({ b, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <h2>{L("הוספה ליומן", "Add to calendar")}</h2>
      <CalendarChoice b={b} onPick={onClose} />
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}

export function Next({ b, now, profile, act }) {
  return (
    <section className="next visit" aria-labelledby="next-title">
      <p className="next-label"><span>{L("הטיפול הבא שלך", "Your next treatment")}</span><span className="soon">{inDays(daysUntil(b.starts_at))}</span></p>
      <h3 id="next-title">{dayFull(b.starts_at)}</h3>
      <p className="heb">{hebDate(b.starts_at, true)}</p>
      <p className="next-time tn">{fmtTime(b.starts_at)}</p>
      <p className="sub"><What b={b} /></p>
      <Actions b={b} now={now} profile={profile} act={act} />
    </section>
  );
}

// nothing is booked: the same place on the page
export function NoNext({ first }) {
  return (
    <section className="next" aria-labelledby="next-title">
      <h3 id="next-title">{first ? L("עוד לא נקבע לך טיפול", "You have no treatment booked yet") : L("אין לך טיפול קרוב", "You have no upcoming treatment")}</h3>
      <p className="sub">{L("אפשר לקבוע טיפול אחד בכל שבוע.", "You can book one treatment each week.")}</p>
    </section>
  );
}

export function Later({ list, onOpen }) {
  if (!list.length) return null;
  return (
    <section className="part later">
      <h3>{L("בהמשך", "Later")}</h3>
      <ul>{list.map((b) => (
        <li key={b.booking_id}><button type="button" className="later-row" onClick={() => onOpen(b)}>
          <span className="tn"><strong>{dayShort(b.starts_at)}</strong>, {fmtTime(b.starts_at)} <span className="sub">· {hebDate(b.starts_at)}</span></span><span className="sub"><What b={b} /></span>
        </button></li>
      ))}</ul>
    </section>
  );
}

export function DetailsSheet({ b, now, profile, act, onClose }) {
  return (
    <Sheet onClose={onClose}>
      <h2><When b={b} /></h2>
      <p className="heb">{hebDate(b.starts_at, true)}</p>
      <p className="sub"><What b={b} /></p>
      <Actions b={b} now={now} profile={profile} act={act} />
      <CloseButton>{L("סגירה", "Close")}</CloseButton>
    </Sheet>
  );
}

const FEW = 4;   // past treatments that show before "show all"
export function Past({ list }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const came = { attended: `✓ ${L("הגעת", "Attended")}`, no_show: L("לא הגעת", "Missed") };
  return (
    <section className="part past">
      <h3>{L("קודמים", "Past")}{list.length > 0 && <span className="tn sub"> ({list.length})</span>}</h3>
        <ul>{(all ? list : list.slice(0, FEW)).map((b) => (
          <li key={b.booking_id}><span><span className="tn">{dayFull(b.starts_at)}, {new Date(b.starts_at).getFullYear()}</span><span className="heb">{hebDate(b.starts_at, true)}</span><span className="sub"><What b={b} /></span></span>
            {came[b.attendance] && <span className={`came ${b.attendance}`}>{came[b.attendance]}</span>}</li>
        ))}</ul>
        {list.length > FEW && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? L("הצגת פחות", "Show fewer") : L("הצגת כל הטיפולים", "Show all")}</button>}
    </section>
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
      <p><When b={b} /><br /><span className="heb">{hebDate(b.starts_at, true)}</span><br /><What b={b} /></p>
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
