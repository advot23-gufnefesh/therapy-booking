import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, fmtTime, fmtDate, fmtFull, fmtNow, fmtWeekday, fmtDateShort, localKey, weekStartKey, addDays,
  israelToDate, daysUntil, errText, paymentLink, verifyPayment, PAY_MINUTES, ORG_PHONE, ORG_WA, sendCancelAlert, signOut, therapistWord, waLink, bookingText, googleCalendarUrl, downloadIcs } from "../lib.js";
import { useApp, TopBar, Modal, Spinner, useTitle } from "../ctx.jsx";

// "having trouble? contact Advot" with a WhatsApp link to the organization
function ContactOrg({ text = "במידה וישנה בעיה יש לפנות לטלפון אדוות" }) {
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
  <span className="sr-only" role="status">{left > 0 && left <= 120_000 ? "נותרו פחות משתי דקות לשמירת השעה" : ""}</span>
);

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

const ATT = { attended: ["הגעת", "b-ok"], no_show: ["לא הגעת", "b-bad"], pending: ["ממתין", "b-neutral"] };

export default function Home() {
  const { session, notify } = useApp();
  const now = useNow();
  useTitle("זימון תורים");
  const [profile, setProfile] = useState(null);
  const [bookings, setBookings] = useState(null);
  const [toCancel, setToCancel] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [kicked, setKicked] = useState(false);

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
    notify(wasPaid ? "הפגישה בוטלה. החזר התשלום יבוצע בנפרד." : "התור בוטל. אפשר לבחור שעה אחרת.");
    loadBookings(); setRefreshKey((k) => k + 1);
  };
  const later = upcoming.slice(1).filter((b) => new Date(b.starts_at) > now);

  // back from the payment page: #/paid/<booking id>
  const [paidRef, setPaidRef] = useState(() => (window.location.hash.match(/^#\/paid\/([0-9a-f-]{36})$/i) || [])[1] ?? null);
  const closePaid = () => { setPaidRef(null); history.replaceState(null, "", window.location.pathname); loadBookings(); setRefreshKey((k) => k + 1); };

  return (
    <div className="shell">
      <TopBar />
      <main id="main" tabIndex={-1}>
      <section className="hello">
        <div>
          <p className="date tnum">{fmtNow(now)}</p>
          <h1>שלום{profile ? `, ${profile.first_name} ${profile.last_name}` : ""}</h1>
        </div>
      </section>

      <div className="grid grid-2">
        <div className="grid" style={{ alignContent: "start" }}>
          {pending.map((b) => <PendingCard key={b.booking_id} b={b} profile={profile} onCancel={setToCancel} onPaid={() => setPaidRef(b.booking_id)} />)}
          <NextCard next={next} onCancel={setToCancel} phone={profile?.phone} />
          {later.length > 0 && (
            <section className="card">
              <div className="card-head"><h2>פגישות מתוכננות נוספות</h2></div>
              <ul className="history">
                {later.map((b) => (
                  <li key={b.booking_id}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{fmtWeekday(b.starts_at)}, {fmtDate(b.starts_at)} · <span className="tnum">{fmtTime(b.starts_at)}</span></div>
                      <div className="muted small">{b.therapist_name}{b.treatment_name ? ` · ${b.treatment_name}` : ""}</div>
                      <BookingActions b={b} phone={profile?.phone} />
                    </div>
                    {new Date(b.starts_at) - Date.now() > 24 * 3600 * 1000
                      ? <button className="btn btn-danger btn-sm" aria-label={`ביטול הפגישה ב${fmtDate(b.starts_at)}`} onClick={() => setToCancel(b)}>ביטול</button>
                      : <span className="muted small">לא ניתן לבטל (פחות מ-24 שעות)</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="card">
            <div className="card-head"><h2>טיפולים קודמים</h2><span className="muted small">{past.length} פגישות</span></div>
            {bookings === null ? <div className="empty"><Spinner /></div>
              : past.length === 0 ? <div className="empty">עוד אין טיפולים קודמים.</div>
              : <ul className="history">
                  {past.map((b) => (
                    <li key={b.booking_id}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{fmtDate(b.starts_at)} · <span className="tnum">{fmtTime(b.starts_at)}</span></div>
                        <div className="muted small">{b.therapist_name}{b.treatment_name ? ` · ${b.treatment_name}` : ""}</div>
                      </div>
                      <span className={`badge ${ATT[b.attendance][1]}`}>{ATT[b.attendance][0]}</span>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>
        <BookingPanel myBookings={bookings ?? []} refreshKey={refreshKey} profile={profile} />
      </div>
      </main>

      {kicked && (
        <Modal onClose={signOut}>
          <h2>החיבור נותק</h2>
          <p className="muted">נכנסת לחשבון ממכשיר או מחלון אחר. מטעמי אבטחה אפשר לפעול רק מחיבור אחד בכל פעם.</p>
          <div className="modal-actions"><button className="btn" onClick={signOut}>התחברות מחדש</button></div>
        </Modal>
      )}

      {paidRef && <PaymentCheck id={paidRef} phone={profile?.phone} onClose={closePaid} />}

      {toCancel && (
        <Modal onClose={() => !cancelBusy && setToCancel(null)}>
          <h2>{toCancel.status === "pending_payment" ? "ביטול התור השמור" : "ביטול הפגישה"}</h2>
          <p className="muted">{toCancel.status === "pending_payment"
            ? "התור עוד לא שולם. אחרי הביטול השעה תתפנה, ותוכלו לבחור שעה אחרת."
            : "אחרי הביטול השעה תתפנה, ותוכלו לקבוע מועד חדש באותו שבוע. ניתן לבטל עד 24 שעות לפני הטיפול."}</p>
          {toCancel.status === "confirmed" && (
            <div className="alert alert-ok" style={{ marginTop: 10 }}>
              <strong>החזר התשלום (הזיכוי) יבוצע בנפרד מהביטול</strong> – הארגון יקבל הודעה על הביטול ויטפל בהחזר.
            </div>
          )}
          <p style={{ marginTop: 10 }}><ContactOrg /></p>
          <div className="summary">
            <div><span className="muted">מועד</span><strong className="tnum">{fmtFull(toCancel.starts_at)}, {fmtTime(toCancel.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(toCancel.therapist_gender)}</span><strong>{toCancel.therapist_name}</strong></div>
          </div>
          <div className="modal-actions">
            <button className="btn btn-danger" onClick={doCancel} disabled={cancelBusy}>{cancelBusy ? <Spinner /> : "כן, לבטל"}</button>
            <button className="btn btn-ghost" onClick={() => setToCancel(null)} disabled={cancelBusy}>חזרה</button>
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
        שליחה לווטסאפ שלי
      </a>
      <div className="cal-menu"
        onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
        onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); } }}>
        <button type="button" ref={btn} className={cls} aria-expanded={open} onClick={() => setOpen(!open)}>הוספה ליומן ▾</button>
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
        <h2>התור ממתין לתשלום</h2>
        <span className="hold-timer" role="timer" style={{ margin: 0 }}><span>שמור עוד</span><strong className="tnum">{mmss(left)}</strong></span>
      </div>
      <div className="summary">
        <div><span className="muted">מועד</span><strong className="tnum">{fmtFull(b.starts_at)}, {fmtTime(b.starts_at)}</strong></div>
        <div><span className="muted">{therapistWord(b.therapist_gender)}</span><strong>{b.therapist_name}</strong></div>
        {b.treatment_name && <div><span className="muted">סוג טיפול</span><strong>{b.treatment_name}</strong></div>}
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>התור ייקבע רק אחרי התשלום. אם לא ישולם בזמן, השעה תשתחרר.</p>
      <div className="inline-actions" style={{ marginTop: 12 }}>
        <a className="btn btn-pay" href={paymentLink(b.booking_id, profile)}>להשלמת התשלום</a>
        <button className="btn btn-ghost btn-sm" onClick={onPaid}>כבר שילמתי – בדיקה</button>
        <button className="btn btn-ghost btn-sm" onClick={() => onCancel(b)}>ביטול</button>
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
        <h2>בודקים את התשלום…</h2>
        <div className="empty"><Spinner /></div>
        <p className="muted small">זה לוקח בדרך כלל כמה שניות. אין צורך לרענן את הדף.</p>
      </>}
      {state === "confirmed" && <>
        <h2>התשלום התקבל – התור נקבע ✓</h2>
        <p className="muted">אישור עם פרטי הפגישה נשלח למייל שלך.</p>
        {b && <>
          <div className="summary">
            <div><span className="muted">מועד</span><strong className="tnum">{fmtFull(b.starts_at)}, {fmtTime(b.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(b.therapist_gender)}</span><strong>{b.therapist_name}</strong></div>
            {b.treatment_name && <div><span className="muted">סוג טיפול</span><strong>{b.treatment_name}</strong></div>}
          </div>
          <p className="small" style={{ margin: "16px 0 8px", fontWeight: 600 }}>לשמור את פרטי התור אצלך:</p>
          <BookingActions b={b} phone={phone} />
        </>}
      </>}
      {state === "waiting" && <>
        <h2>עוד לא קיבלנו אישור תשלום</h2>
        <p className="muted">אם שילמתם, האישור יגיע בדקות הקרובות והתור יופיע כמאושר. אפשר ללחוץ שוב על "כבר שילמתי – בדיקה". אם הבעיה נמשכת, צרו קשר עם הארגון.</p>
      </>}
      {state === "expired" && <>
        <h2>זמן השמירה הסתיים</h2>
        <p className="muted">לא מצאנו תשלום בזמן, והשעה שוחררה. אם שילמתם בכל זאת, צרו קשר עם הארגון ונסדר זאת.</p>
      </>}
      {state === "not_found" && <>
        <h2>התור לא נמצא</h2>
        <p className="muted">ייתכן שהתור בוטל או שזמן השמירה עבר. אם שילמתם, צרו קשר עם הארגון ונסדר זאת.</p>
      </>}
      {state === "error" && <>
        <h2>לא הצלחנו לבדוק את התשלום</h2>
        <p className="muted">נסו שוב בעוד רגע. אם שילמתם, התור יאושר אוטומטית ברגע שהאישור יתקבל.</p>
      </>}
      {state !== "checking" && state !== "confirmed" && <p style={{ marginTop: 10 }}><ContactOrg /></p>}
      </div>
      {state !== "checking" && <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>סגירה</button></div>}
    </Modal>
  );
}

function NextCard({ next, onCancel, phone }) {
  if (!next) {
    return (
      <section className="card next-card">
        <p className="eyebrow">הפגישה הבאה</p>
        <h2 style={{ marginTop: 10 }}>אין פגישה מתוכננת</h2>
        <p style={{ opacity: .85, marginTop: 8 }}>בחרו שעה פנויה מהיומן כדי לקבוע את הפגישה השבועית.</p>
      </section>
    );
  }
  const d = daysUntil(next.starts_at);
  const canCancel = new Date(next.starts_at) - Date.now() > 24 * 3600 * 1000;
  return (
    <section className="card next-card">
      <p className="eyebrow">הפגישה הבאה</p>
      <div className="countdown">
        {d === 0 ? <span className="num">היום</span>
          : d === 1 ? <span className="num">מחר</span>
          : <><span className="num tnum">{d}</span><span>ימים</span></>}
      </div>
      <div className="next-meta">
        <span>{fmtFull(next.starts_at)}</span>
        <span className="tnum">{fmtTime(next.starts_at)}–{fmtTime(next.ends_at)} · {therapistWord(next.therapist_gender)}: {next.therapist_name}</span>
        {next.treatment_name && <span>{next.treatment_name}</span>}
        <span className="small" style={{ opacity: .8 }}>✓ שולם{next.confirmation_sent_at ? " · אישור נשלח למייל" : ""}</span>
      </div>
      <BookingActions b={next} phone={phone} onDark />
      <div className="inline-actions" style={{ marginTop: 12 }}>
        {canCancel
          ? <button className="btn btn-ghost btn-sm" onClick={() => onCancel(next)}>ביטול הפגישה</button>
          : <span className="small" style={{ opacity: .85 }}>לא ניתן לבטל פחות מ-24 שעות לפני הטיפול.</span>}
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
      if (ms <= 0) { setPick(null); setHoldUntil(null); notify("זמן השמירה הסתיים והשעה שוחררה. אפשר לבחור שוב."); load(); }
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
          <h2>קביעת פגישה</h2>
          <p className="muted small" style={{ marginTop: 4 }}>פגישה אחת בכל שבוע</p>
        </div>
        <div className="week-nav">
          <button className="btn btn-ghost btn-sm" aria-label="שבוע קודם" disabled={week <= thisWeek} onClick={() => setWeek(addDays(week, -7))}>→</button>
          <span className="week-label tnum" aria-live="polite">{fmtDateShort(week + "T12:00:00Z")} – {fmtDateShort(addDays(week, 6) + "T12:00:00Z")}</span>
          <button className="btn btn-ghost btn-sm" aria-label="שבוע הבא" disabled={week >= addDays(thisWeek, 49)} onClick={() => setWeek(addDays(week, 7))}>←</button>
        </div>
      </div>

      {types.length > 0 && (
        <div className="filters" role="group" aria-label="סינון לפי סוג טיפול">
          <button className="chip" aria-pressed={type === "all"} onClick={() => setType("all")}>כל סוגי הטיפול</button>
          {types.map(([id, name]) => (
            <button key={id} className="chip" aria-pressed={type === id} onClick={() => setType(id)}>{name}</button>
          ))}
        </div>
      )}

      {therapists.length > 1 && (
        <div className="filters" role="group" aria-label="סינון לפי מטפל">
          <button className="chip" aria-pressed={therapist === "all"} onClick={() => setTherapist("all")}>כל המטפלים</button>
          {therapists.map(([id, name]) => (
            <button key={id} className="chip" aria-pressed={therapist === id} onClick={() => setTherapist(id)}>{name}</button>
          ))}
        </div>
      )}

      {hasThisWeek && <div className="alert alert-ok">כבר קבעת פגישה לשבוע הזה. אפשר לעבור לשבוע אחר.</div>}

      {slots === null ? <div className="empty"><Spinner /></div>
        : days.length === 0 ? <div className="empty">אין שעות פנויות בשבוע הזה עדיין.</div>
        : <div className="days">
            {days.map(([key, list]) => (
              <div className="day" key={key}>
                <div className="day-head"><h3>{fmtWeekday(key + "T12:00:00Z")}</h3><span className="muted small tnum">{fmtDateShort(key + "T12:00:00Z")}</span></div>
                <div className="slot-list">
                  {list.map((s) => (
                    <button key={s.slot_id} className={`slot${s.is_mine ? " mine" : ""}`}
                      disabled={s.is_taken || hasThisWeek} onClick={() => openPick(s)}>
                      <span className="tnum" style={{ fontWeight: 600 }}>{fmtTime(s.starts_at)}</span>
                      <span className="who">{s.is_mine ? "שלך" : s.is_taken ? "תפוס" : s.therapist_name}</span>
                      <span className="sr-only">{`${fmtWeekday(s.starts_at)} ${fmtDate(s.starts_at)}`}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>}

      {pick && (
        <Modal onClose={() => !busy && closePick()}>
          <h2>אישור הזמנה</h2>
          <TimeWarning left={left} />
          <div className="hold-timer" role="timer">
            <span>השעה שמורה עבורך עוד</span>
            <strong className="tnum">{Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}</strong>
          </div>
          <p className="muted">כדי לקבוע את התור יש לשלם בדף התשלום המאובטח. אחרי התשלום יישלח אליך מייל עם פרטי הפגישה. ניתן לבטל עד 24 שעות לפני הטיפול.</p>
          <div className="summary">
            <div><span className="muted">יום</span><strong>{fmtFull(pick.starts_at)}</strong></div>
            <div><span className="muted">שעה</span><strong className="tnum">{fmtTime(pick.starts_at)}–{fmtTime(pick.ends_at)}</strong></div>
            <div><span className="muted">{therapistWord(pick.therapist_gender)}</span><strong>{pick.therapist_name}</strong></div>
            {pick.treatments.length === 1 && <div><span className="muted">סוג טיפול</span><strong>{pick.treatments[0].name}</strong></div>}
          </div>
          {pick.treatments.length > 1 && (
            <div className="field" style={{ marginTop: 14 }}>
              <label htmlFor="ptype">סוג טיפול</label>
              <select id="ptype" className="input" value={pickType} onChange={(e) => setPickType(e.target.value)}>
                <option value="" disabled>בחרו סוג טיפול</option>
                {pick.treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
          <div className="pay-box">
            <span className="small"><strong>התור ייקבע רק לאחר התשלום.</strong> אחרי הלחיצה השעה נשמרת עבורך {PAY_MINUTES} דקות להשלמת התשלום.</span>
          </div>
          <div className="modal-actions">
            <button className="btn" onClick={book} disabled={busy || (pick.treatments.length > 1 && !pickType)}>{busy ? <Spinner /> : "המשך לתשלום"}</button>
            <button className="btn btn-ghost" onClick={closePick} disabled={busy}>חזרה</button>
          </div>
        </Modal>
      )}

    </section>
  );
}
