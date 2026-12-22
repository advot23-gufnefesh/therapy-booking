import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, fmtTime, fmtDate, fmtFull, fmtNow, fmtWeekday, fmtDateShort, localKey, weekStartKey, addDays,
  israelToDate, daysUntil, errText, paymentLink, verifyPayment, PAY_MINUTES, ORG_PHONE, ORG_WA, sendCancelAlert, signOut, therapistWord, waLink, bookingText, googleCalendarUrl, downloadIcs } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, TopBar, Modal, Spinner, Db, useTitle } from "../ctx.jsx";

// "having trouble? contact Advot" with a WhatsApp link to the organization
function ContactOrg({ text = L("במידה וישנה בעיה יש לפנות לטלפון אדוות", "If you have a problem, contact Advot") }) {
  return (
    <span className="small">{text}:{" "}
      <a href={ORG_WA} target="_blank" rel="noopener noreferrer" className="org-wa" dir="ltr">{ORG_PHONE}</a> (WhatsApp)
    </span>
  );
}

// signed in from another window/device → this one is disconnected
const kickedEvent = "advot-session-replaced";
const isKicked = (e) => String(e?.message ?? e ?? "").includes("SESSION_REPLACED");
function kick() { window.dispatchEvent(new Event(kickedEvent)); }

// tells screen-reader users once that a reservation is about to run out (the clock itself is not read out)
const TimeWarning = ({ left }) => (
  <span className="sr-only" role="status">{left > 0 && left <= 120_000 ? L("נותרו פחות משתי דקות לשמירת השעה", "Less than two minutes left to keep this time") : ""}</span>
);

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

const att = (a) => ({ attended: [L("הגעת", "Attended"), "b-ok"], no_show: [L("לא הגעת", "Missed"), "b-bad"], pending: [L("ממתין", "Not marked yet"), "b-neutral"] })[a];

export default function Home() {
  const { session, notify } = useApp();
  const now = useNow();
  useTitle(L("זימון תורים", "Appointments"));
  const [profile, setProfile] = useState(null);
  const [bookings, setBookings] = useState(null);
  const [toCancel, setToCancel] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [kicked, setKicked] = useState(false);
  const [homeKey, setHomeKey] = useState(0);   // the logo brings the booking panel back to this week, no filters

  // only the most recent sign-in may act; check now and then, and react at once to a refused action
  useEffect(() => {
    const on = () => setKicked(true);
    window.addEventListener(kickedEvent, on);
    const check = async () => {
      const { data, error } = await supabase.rpc("session_ok");
      if (!error && data === false) setKicked(true);
    };
    check();
    const t = setInterval(check, 20_000);
    const vis = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener(kickedEvent, on); clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, []);

  const loadBookings = useCallback(async () => {
    const { data } = await supabase.rpc("my_bookings");
    setBookings(data ?? []);
  }, []);

  useEffect(() => {
    supabase.from("profiles").select("first_name,last_name,phone,email").eq("id", session.user.id).single()
      .then(({ data }) => setProfile(data));
    loadBookings();
  }, [session.user.id, loadBookings]);

  const pending = useMemo(() => (bookings ?? []).filter((b) => b.status === "pending_payment"), [bookings]);
  const upcoming = useMemo(() => (bookings ?? []).filter((b) => b.status === "confirmed" && new Date(b.ends_at) > now)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)), [bookings, now]);
  const past = useMemo(() => (bookings ?? []).filter((b) => b.status === "confirmed" && new Date(b.ends_at) <= now), [bookings, now]);
  const next = upcoming[0];

  const doCancel = async () => {
    setCancelBusy(true);
    const wasPaid = toCancel.status === "confirmed";
    const { data: cancellationId, error } = await supabase.rpc("cancel_booking", { p_booking_id: toCancel.booking_id });
    setCancelBusy(false); setToCancel(null);
    if (error) { if (isKicked(error)) return kick(); loadBookings(); return notify(errText(error)); }
    sendCancelAlert(cancellationId);   // tells the organization (refund reminder)
    notify(wasPaid
      ? L("הפגישה בוטלה. החזר התשלום יבוצע בנפרד.", "Appointment canceled. Your refund will be handled separately.")
      : L("התור בוטל. אפשר לבחור שעה אחרת.", "Appointment canceled. You can choose another time."));
    loadBookings(); setRefreshKey((k) => k + 1);
  };
  const later = upcoming.slice(1).filter((b) => new Date(b.starts_at) > now);

  // back from the payment page: #/paid/<booking id>
  const [paidRef, setPaidRef] = useState(() => (window.location.hash.match(/^#\/paid\/([0-9a-f-]{36})$/i) || [])[1] ?? null);
  const closePaid = () => { setPaidRef(null); history.replaceState(null, "", window.location.pathname); loadBookings(); setRefreshKey((k) => k + 1); };

  return (
    <div className="shell">
      <TopBar onHome={() => { setHomeKey((k) => k + 1); loadBookings(); }} />
      <main id="main" tabIndex={-1}>
      <section className="hello">
        <div>
          <p className="date tnum">{fmtNow(now)}</p>
          <h1>{L("שלום", "Hello")}{profile ? `, ${profile.first_name} ${profile.last_name}` : ""}</h1>
        </div>
      </section>

      <div className="grid grid-2">
        <div className="grid" style={{ alignContent: "start" }}>
          {pending.map((b) => <PendingCard key={b.booking_id} b={b} profile={profile} onCancel={setToCancel} onPaid={() => setPaidRef(b.booking_id)} />)}
          <NextCard next={next} onCancel={setToCancel} phone={profile?.phone} />
          {later.length > 0 && (
            <section className="card">
              <div className="card-head"><h2>{L("פגישות מתוכננות נוספות", "More upcoming appointments")}</h2></div>
              <ul className="history">
                {later.map((b) => (
                  <li key={b.booking_id}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{fmtWeekday(b.starts_at)}, {fmtDate(b.starts_at)} · <span className="tnum">{fmtTime(b.starts_at)}</span></div>
                      <div className="muted small"><Db>{b.therapist_name}</Db>{b.treatment_name && <> · <Db>{b.treatment_name}</Db></>}</div>
                      <BookingActions b={b} phone={profile?.phone} />
                    </div>
                    {new Date(b.starts_at) - Date.now() > 24 * 3600 * 1000
                      ? <button className="btn btn-danger btn-sm" aria-label={L(`ביטול הפגישה ב${fmtDate(b.starts_at)}`, `Cancel the appointment on ${fmtDate(b.starts_at)}`)} onClick={() => setToCancel(b)}>{L("ביטול", "Cancel")}</button>
                      : <span className="muted small">{L("לא ניתן לבטל (פחות מ-24 שעות)", "Can't be canceled (less than 24 hours away)")}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="card">
            <div className="card-head"><h2>{L("טיפולים קודמים", "Past sessions")}</h2><span className="muted small">{past.length} {L("פגישות", past.length === 1 ? "session" : "sessions")}</span></div>
            {bookings === null ? <div className="empty"><Spinner /></div>
              : past.length === 0 ? <div className="empty">{L("עוד אין טיפולים קודמים.", "No past sessions yet.")}</div>
              : <ul className="history">
                  {past.map((b) => (
                    <li key={b.booking_id}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{fmtDate(b.starts_at)} · <span className="tnum">{fmtTime(b.starts_at)}</span></div>
                        <div className="muted small"><Db>{b.therapist_name}</Db>{b.treatment_name && <> · <Db>{b.treatment_name}</Db></>}</div>
                      </div>
                      <span className={`badge ${att(b.attendance)[1]}`}>{att(b.attendance)[0]}</span>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>
        <BookingPanel key={homeKey} myBookings={bookings ?? []} refreshKey={refreshKey} profile={profile} />
      </div>
      </main>

      {kicked && (
        <Modal onClose={signOut}>
          <h2>{L("החיבור נותק", "You were signed out")}</h2>
          <p className="muted">{L("נכנסת לחשבון ממכשיר או מחלון אחר. מטעמי אבטחה אפשר לפעול רק מחיבור אחד בכל פעם.", "You signed in from another device or window. For security, only one sign-in can be active at a time.")}</p>
          <div className="modal-actions"><button className="btn" onClick={signOut}>{L("התחברות מחדש", "Sign in again")}</button></div>
        </Modal>
      )}

      {paidRef && <PaymentCheck id={paidRef} phone={profile?.phone} onClose={closePaid} />}

      {toCancel && (
        <Modal onClose={() => !cancelBusy && setToCancel(null)}>
          <h2>{toCancel.status === "pending_payment" ? L("ביטול התור השמור", "Cancel the held appointment") : L("ביטול הפגישה", "Cancel appointment")}</h2>
          <p className="muted">{toCancel.status === "pending_payment"
            ? L("התור עוד לא שולם. אחרי הביטול השעה תתפנה, ותוכלו לבחור שעה אחרת.", "This appointment has not been paid for. Once you cancel, the time opens up and you can choose another one.")
            : L("אחרי הביטול השעה תתפנה, ותוכלו לקבוע מועד חדש באותו שבוע. ניתן לבטל עד 24 שעות לפני הטיפול.", "Once you cancel, the time opens up and you can book another one in the same week. You can cancel up to 24 hours before the session.")}</p>
          {toCancel.status === "confirmed" && (
            <div className="alert alert-ok" style={{ marginTop: 10 }}>
              <strong>{L("החזר התשלום (הזיכוי) יבוצע בנפרד מהביטול", "Your refund is handled separately from the cancellation")}</strong>{L(" – הארגון יקבל הודעה על הביטול ויטפל בהחזר.", ". Advot will be told about the cancellation and will take care of it.")}
            </div>
          )}
          <p style={{ marginTop: 10 }}><ContactOrg /></p>
          <div className="summary">
            <div><span className="muted">{L("מועד", "When")}</span><strong className="tnum">{fmtFull(toCancel.starts_at)}, {fmtTime(toCancel.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(toCancel.therapist_gender)}</span><strong><Db>{toCancel.therapist_name}</Db></strong></div>
          </div>
          <div className="modal-actions">
            <button className="btn btn-danger" onClick={doCancel} disabled={cancelBusy}>{cancelBusy ? <Spinner /> : L("כן, לבטל", "Yes, cancel it")}</button>
            <button className="btn btn-ghost" onClick={() => setToCancel(null)} disabled={cancelBusy}>{L("חזרה", "Back")}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// WhatsApp-to-self + add to calendar, for one booking
function BookingActions({ b, phone, onDark }) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  const cls = "btn btn-sm btn-ghost";
  return (
    <div className="share-row">
      <a className="btn btn-wa btn-sm" href={waLink(phone || "", bookingText(b))} target="_blank" rel="noopener noreferrer">
        {L("שליחה לווטסאפ שלי", "Send to my WhatsApp")}
      </a>
      <div className="cal-menu"
        onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
        onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); } }}>
        <button type="button" ref={btn} className={cls} aria-expanded={open} onClick={() => setOpen(!open)}>{L("הוספה ליומן ▾", "Add to calendar ▾")}</button>
        {open && (
          <div className="cal-pop" onMouseLeave={() => setOpen(false)}>
            <a href={googleCalendarUrl(b)} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>Google Calendar</a>
            <button type="button" onClick={() => { downloadIcs(b); setOpen(false); }}>iPhone / Apple / Outlook</button>
          </div>
        )}
      </div>
    </div>
  );
}

const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

function useCountdown(until) {
  const [left, setLeft] = useState(() => Math.max(0, new Date(until) - Date.now()));
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, new Date(until) - Date.now())), 1000);
    return () => clearInterval(t);
  }, [until]);
  return left;
}

// a booking that is saved but not paid yet
function PendingCard({ b, profile, onCancel, onPaid }) {
  const left = useCountdown(b.payment_expires_at);
  if (left === 0) return null;   // expired: the slot is free again
  return (
    <section className="card pending-card">
      <TimeWarning left={left} />
      <div className="card-head">
        <h2>{L("התור ממתין לתשלום", "Waiting for payment")}</h2>
        <span className="hold-timer" role="timer" style={{ margin: 0 }}><span>{L("שמור עוד", "Held for")}</span><strong className="tnum">{mmss(left)}</strong></span>
      </div>
      <div className="summary">
        <div><span className="muted">{L("מועד", "When")}</span><strong className="tnum">{fmtFull(b.starts_at)}, {fmtTime(b.starts_at)}</strong></div>
        <div><span className="muted">{therapistWord(b.therapist_gender)}</span><strong><Db>{b.therapist_name}</Db></strong></div>
        {b.treatment_name && <div><span className="muted">{L("סוג טיפול", "Treatment type")}</span><strong><Db>{b.treatment_name}</Db></strong></div>}
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>{L("התור ייקבע רק אחרי התשלום. אם לא ישולם בזמן, השעה תשתחרר.", "Your appointment is booked only after you pay. If you do not pay in time, the time is released.")}</p>
      <div className="inline-actions" style={{ marginTop: 12 }}>
        <a className="btn btn-pay" href={paymentLink(b.booking_id, profile)}>{L("להשלמת התשלום", "Complete payment")}</a>
        <button className="btn btn-ghost btn-sm" onClick={onPaid}>{L("כבר שילמתי – בדיקה", "I already paid, check now")}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => onCancel(b)}>{L("ביטול", "Cancel")}</button>
      </div>
    </section>
  );
}

// checks with the server (which asks Peach) until the payment is confirmed, for up to ~2 minutes
function PaymentCheck({ id, phone, onClose }) {
  const [state, setState] = useState("checking");   // checking | confirmed | waiting | expired | not_found | error
  const [b, setB] = useState(null);
  useEffect(() => {
    let alive = true, tries = 0, t;
    const run = async () => {
      tries++;
      let r;
      try { r = await verifyPayment(id); } catch { r = { status: "error" }; }
      if (!alive) return;
      if (r.status === "confirmed") {
        const { data } = await supabase.rpc("my_bookings");
        if (!alive) return;
        setB((data ?? []).find((x) => x.booking_id === id) ?? null);
        return setState("confirmed");
      }
      if (r.status === "not_found") return setState("not_found");
      if (tries >= 30) return setState(r.status === "expired" ? "expired" : r.status === "error" ? "error" : "waiting");
      t = setTimeout(run, 4000);
    };
    run();
    return () => { alive = false; clearTimeout(t); };
  }, [id]);

  return (
    <Modal onClose={onClose}>
      <div aria-live="polite">
      {state === "checking" && <>
        <h2>{L("בודקים את התשלום…", "Checking your payment…")}</h2>
        <div className="empty"><Spinner /></div>
        <p className="muted small">{L("זה לוקח בדרך כלל כמה שניות. אין צורך לרענן את הדף.", "This usually takes a few seconds. You do not need to refresh the page.")}</p>
      </>}
      {state === "confirmed" && <>
        <h2>{L("התשלום התקבל – התור נקבע ✓", "Payment received, your appointment is booked ✓")}</h2>
        <p className="muted">{L("אישור עם פרטי הפגישה נשלח למייל שלך.", "We emailed you a confirmation with the appointment details.")}</p>
        {b && <>
          <div className="summary">
            <div><span className="muted">{L("מועד", "When")}</span><strong className="tnum">{fmtFull(b.starts_at)}, {fmtTime(b.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(b.therapist_gender)}</span><strong><Db>{b.therapist_name}</Db></strong></div>
            {b.treatment_name && <div><span className="muted">{L("סוג טיפול", "Treatment type")}</span><strong><Db>{b.treatment_name}</Db></strong></div>}
          </div>
          <p className="small" style={{ margin: "16px 0 8px", fontWeight: 600 }}>{L("לשמור את פרטי התור אצלך:", "Keep the appointment details:")}</p>
          <BookingActions b={b} phone={phone} />
        </>}
      </>}
      {state === "waiting" && <>
        <h2>{L("עוד לא קיבלנו אישור תשלום", "We have not received the payment confirmation yet")}</h2>
        <p className="muted">{L('אם שילמתם, האישור יגיע בדקות הקרובות והתור יופיע כמאושר. אפשר ללחוץ שוב על "כבר שילמתי – בדיקה". אם הבעיה נמשכת, צרו קשר עם הארגון.',
          'If you paid, the confirmation will arrive in the next few minutes. You can press "I already paid, check now" again. If the problem continues, contact Advot.')}</p>
      </>}
      {state === "expired" && <>
        <h2>{L("זמן השמירה הסתיים", "The time is no longer held")}</h2>
        <p className="muted">{L("לא מצאנו תשלום בזמן, והשעה שוחררה. אם שילמתם בכל זאת, צרו קשר עם הארגון ונסדר זאת.", "We did not find a payment in time, so the time was released. If you did pay, contact Advot and we will sort it out.")}</p>
      </>}
      {state === "not_found" && <>
        <h2>{L("התור לא נמצא", "Appointment not found")}</h2>
        <p className="muted">{L("ייתכן שהתור בוטל או שזמן השמירה עבר. אם שילמתם, צרו קשר עם הארגון ונסדר זאת.", "It may have been canceled, or the time to pay ran out. If you paid, contact Advot and we will sort it out.")}</p>
      </>}
      {state === "error" && <>
        <h2>{L("לא הצלחנו לבדוק את התשלום", "We could not check the payment")}</h2>
        <p className="muted">{L("נסו שוב בעוד רגע. אם שילמתם, התור יאושר אוטומטית ברגע שהאישור יתקבל.", "Try again in a moment. If you paid, the appointment will be confirmed as soon as the payment confirmation arrives.")}</p>
      </>}
      {state !== "checking" && state !== "confirmed" && <p style={{ marginTop: 10 }}><ContactOrg /></p>}
      </div>
      {state !== "checking" && <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>{L("סגירה", "Close")}</button></div>}
    </Modal>
  );
}

function NextCard({ next, onCancel, phone }) {
  if (!next) {
    return (
      <section className="card next-card">
        <p className="eyebrow">{L("הפגישה הבאה", "Next appointment")}</p>
        <h2 style={{ marginTop: 10 }}>{L("אין פגישה מתוכננת", "Nothing booked yet")}</h2>
        <p style={{ opacity: .85, marginTop: 8 }}>{L("בחרו שעה פנויה מהיומן כדי לקבוע את הפגישה השבועית.", "Choose an open time from the calendar to book your weekly session.")}</p>
      </section>
    );
  }
  const d = daysUntil(next.starts_at);
  const canCancel = new Date(next.starts_at) - Date.now() > 24 * 3600 * 1000;
  return (
    <section className="card next-card">
      <p className="eyebrow">{L("הפגישה הבאה", "Next appointment")}</p>
      <div className="countdown">
        {d === 0 ? <span className="num">{L("היום", "Today")}</span>
          : d === 1 ? <span className="num">{L("מחר", "Tomorrow")}</span>
          : <><span className="num tnum">{d}</span><span>{L("ימים", "days")}</span></>}
      </div>
      <div className="next-meta">
        <span>{fmtFull(next.starts_at)}</span>
        <span className="tnum">{fmtTime(next.starts_at)}–{fmtTime(next.ends_at)} · {therapistWord(next.therapist_gender)}: <Db>{next.therapist_name}</Db></span>
        {next.treatment_name && <span><Db>{next.treatment_name}</Db></span>}
        <span className="small" style={{ opacity: .8 }}>✓ {L("שולם", "Paid")}{next.confirmation_sent_at ? L(" · אישור נשלח למייל", " · Confirmation emailed") : ""}</span>
      </div>
      <BookingActions b={next} phone={phone} onDark />
      <div className="inline-actions" style={{ marginTop: 12 }}>
        {canCancel
          ? <button className="btn btn-ghost btn-sm" onClick={() => onCancel(next)}>{L("ביטול הפגישה", "Cancel appointment")}</button>
          : <span className="small" style={{ opacity: .85 }}>{L("לא ניתן לבטל פחות מ-24 שעות לפני הטיפול.", "You can't cancel less than 24 hours before the session.")}</span>}
      </div>
      <div style={{ marginTop: 10, opacity: .9 }}><ContactOrg />
      </div>
    </section>
  );
}

function BookingPanel({ myBookings, refreshKey, profile }) {
  const { notify } = useApp();
  const [week, setWeek] = useState(() => weekStartKey());
  const [slots, setSlots] = useState(null);
  const [therapist, setTherapist] = useState("all");
  const [type, setType] = useState("all");
  const [pick, setPick] = useState(null);
  const [pickType, setPickType] = useState("");
  const [busy, setBusy] = useState(false);
  const [holdUntil, setHoldUntil] = useState(null);
  const [left, setLeft] = useState(0);
  const thisWeek = weekStartKey();

  const load = useCallback(async () => {
    setSlots(null);
    const from = israelToDate(week, "00:00"), to = israelToDate(addDays(week, 7), "00:00");
    const { data, error } = await supabase.rpc("get_week_slots", { p_from: from.toISOString(), p_to: to.toISOString() });
    setSlots(error ? [] : data);
  }, [week]);
  useEffect(() => { load(); }, [load, refreshKey]);

  // live countdown of the 5-minute hold; when it runs out the slot is released
  useEffect(() => {
    if (!holdUntil) return;
    const tick = () => {
      const ms = holdUntil - Date.now();
      setLeft(Math.max(0, ms));
      if (ms <= 0) { setPick(null); setHoldUntil(null); notify(L("זמן השמירה הסתיים והשעה שוחררה. אפשר לבחור שוב.", "The time is no longer held for you. You can choose again.")); load(); }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [holdUntil, notify, load]);

  const hasThisWeek = myBookings.some((b) => weekStartKey(b.starts_at) === week);
  const therapists = useMemo(() => [...new Map((slots ?? []).map((s) => [s.therapist_id, s.therapist_name])).entries()], [slots]);
  const types = useMemo(() => [...new Map((slots ?? []).flatMap((s) => s.treatments.map((t) => [t.id, t.name]))).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "he")), [slots]);
  const openPick = async (s) => {
    setPickType(type !== "all" && s.treatments.some((t) => t.id === type) ? type : s.treatments.length === 1 ? s.treatments[0].id : "");
    const { data: until, error } = await supabase.rpc("hold_slot", { p_slot_id: s.slot_id });
    if (error) { if (isKicked(error)) return kick(); notify(errText(error)); load(); return; }
    setHoldUntil(new Date(until).getTime());
    setPick(s);
  };
  const closePick = () => {
    if (pick) supabase.rpc("release_hold", { p_slot_id: pick.slot_id });
    setPick(null); setHoldUntil(null);
  };
  const days = useMemo(() => {
    const m = new Map();
    for (let i = 0; i < 7; i++) m.set(addDays(week, i), []);
    (slots ?? []).filter((s) => (therapist === "all" || s.therapist_id === therapist)
        && (type === "all" || s.treatments.some((t) => t.id === type)))
      .forEach((s) => m.get(localKey(s.starts_at))?.push(s));
    return [...m.entries()].filter(([, list]) => list.length);
  }, [slots, week, therapist, type]);

  const book = async () => {
    setBusy(true);
    const { data: id, error } = await supabase.rpc("book_slot", { p_slot_id: pick.slot_id, p_treatment_type_id: pickType || null });
    if (error) { setBusy(false); setPick(null); setHoldUntil(null); if (isKicked(error)) return kick(); notify(errText(error)); load(); return; }
    window.location.href = paymentLink(id, profile);   // the slot stays reserved while they pay
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{L("קביעת פגישה", "Book an appointment")}</h2>
          <p className="muted small" style={{ marginTop: 4 }}>{L("פגישה אחת בכל שבוע", "One session per week")}</p>
        </div>
        <div className="week-nav">
          <button className="btn btn-ghost btn-sm" aria-label={L("שבוע קודם", "Previous week")} disabled={week <= thisWeek} onClick={() => setWeek(addDays(week, -7))}>{L("→", "←")}</button>
          <span className="week-label tnum" aria-live="polite">{fmtDateShort(week + "T12:00:00Z")} – {fmtDateShort(addDays(week, 6) + "T12:00:00Z")}</span>
          <button className="btn btn-ghost btn-sm" aria-label={L("שבוע הבא", "Next week")} disabled={week >= addDays(thisWeek, 49)} onClick={() => setWeek(addDays(week, 7))}>{L("←", "→")}</button>
        </div>
      </div>

      {types.length > 0 && (
        <div className="filters" role="group" aria-label={L("סינון לפי סוג טיפול", "Filter by treatment type")}>
          <button className="chip" aria-pressed={type === "all"} onClick={() => setType("all")}>{L("כל סוגי הטיפול", "All treatment types")}</button>
          {types.map(([id, name]) => (
            <button key={id} className="chip" aria-pressed={type === id} onClick={() => setType(id)}><Db>{name}</Db></button>
          ))}
        </div>
      )}

      {therapists.length > 1 && (
        <div className="filters" role="group" aria-label={L("סינון לפי מטפל", "Filter by therapist")}>
          <button className="chip" aria-pressed={therapist === "all"} onClick={() => setTherapist("all")}>{L("כל המטפלים", "All therapists")}</button>
          {therapists.map(([id, name]) => (
            <button key={id} className="chip" aria-pressed={therapist === id} onClick={() => setTherapist(id)}><Db>{name}</Db></button>
          ))}
        </div>
      )}

      {hasThisWeek && <div className="alert alert-ok week-note" role="status">{L("כבר קבעת פגישה לשבוע הזה. אפשר לעבור לשבוע אחר.", "You already have an appointment this week. You can move to another week.")}</div>}

      {slots === null ? <div className="empty"><Spinner /></div>
        : days.length === 0 ? <div className="empty">{L("אין שעות פנויות בשבוע הזה עדיין.", "No open times this week yet.")}</div>
        : <div className={`days${hasThisWeek ? " week-blocked" : ""}`}>
            {days.map(([key, list]) => (
              <div className="day" key={key}>
                <div className="day-head"><h3>{fmtWeekday(key + "T12:00:00Z")}</h3><span className="muted small tnum">{fmtDateShort(key + "T12:00:00Z")}</span></div>
                <div className="slot-list">
                  {list.map((s) => (
                    <button key={s.slot_id} className={`slot${s.is_mine ? " mine" : ""}`}
                      disabled={s.is_taken || hasThisWeek} onClick={() => openPick(s)}>
                      <span className="tnum" style={{ fontWeight: 600 }}>{fmtTime(s.starts_at)}</span>
                      <span className="who">{s.is_mine ? L("שלך", "Yours") : s.is_taken ? L("תפוס", "Taken") : <Db>{s.therapist_name}</Db>}</span>
                      <span className="sr-only">{`${fmtWeekday(s.starts_at)} ${fmtDate(s.starts_at)}`}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>}

      {pick && (
        <Modal onClose={() => !busy && closePick()}>
          <h2>{L("אישור הזמנה", "Confirm your booking")}</h2>
          <TimeWarning left={left} />
          <div className="hold-timer" role="timer">
            <span>{L("השעה שמורה עבורך עוד", "This time is held for you for")}</span>
            <strong className="tnum">{Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}</strong>
          </div>
          <p className="muted">{L("כדי לקבוע את התור יש לשלם בדף התשלום המאובטח. אחרי התשלום יישלח אליך מייל עם פרטי הפגישה. ניתן לבטל עד 24 שעות לפני הטיפול.", "To book, pay on the secure payment page. After you pay, we email you the appointment details. You can cancel up to 24 hours before the session.")}</p>
          <div className="summary">
            <div><span className="muted">{L("יום", "Day")}</span><strong>{fmtFull(pick.starts_at)}</strong></div>
            <div><span className="muted">{L("שעה", "Time")}</span><strong className="tnum">{fmtTime(pick.starts_at)}–{fmtTime(pick.ends_at)}</strong></div>
            <div><span className="muted">{therapistWord(pick.therapist_gender)}</span><strong><Db>{pick.therapist_name}</Db></strong></div>
            {pick.treatments.length === 1 && <div><span className="muted">{L("סוג טיפול", "Treatment type")}</span><strong><Db>{pick.treatments[0].name}</Db></strong></div>}
          </div>
          {pick.treatments.length > 1 && (
            <div className="field" style={{ marginTop: 14 }}>
              <label htmlFor="ptype">{L("סוג טיפול", "Treatment type")}</label>
              <select id="ptype" className="input" value={pickType} onChange={(e) => setPickType(e.target.value)}>
                <option value="" disabled>{L("בחרו סוג טיפול", "Choose a treatment type")}</option>
                {pick.treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          <div className="pay-box">
            <span className="small"><strong>{L("התור ייקבע רק לאחר התשלום.", "Your appointment is booked only after you pay.")}</strong> {L(`אחרי הלחיצה השעה נשמרת עבורך ${PAY_MINUTES} דקות להשלמת התשלום.`, `After you continue, we hold the time for ${PAY_MINUTES} minutes while you pay.`)}</span>
          </div>
          <div className="modal-actions">
            <button className="btn" onClick={book} disabled={busy || (pick.treatments.length > 1 && !pickType)}>{busy ? <Spinner /> : L("המשך לתשלום", "Continue to payment")}</button>
            <button className="btn btn-ghost" onClick={closePick} disabled={busy}>{L("חזרה", "Back")}</button>
          </div>
        </Modal>
      )}

    </section>
  );
}
