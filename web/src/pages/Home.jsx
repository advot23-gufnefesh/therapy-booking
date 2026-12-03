import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, fmtTime, fmtDate, fmtFull, fmtNow, fmtWeekday, fmtDateShort, localKey, weekStartKey, addDays,
  israelToDate, daysUntil, errText, sendConfirmation, PAYMENT_URL, therapistWord, waLink, bookingText, googleCalendarUrl, downloadIcs } from "../lib.js";
import { useApp, TopBar, Modal } from "../ctx.jsx";

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

const ATT = { attended: ["הגעת", "b-ok"], no_show: ["לא הגעת", "b-bad"], pending: ["ממתין", "b-neutral"] };

export default function Home() {
  const { session, notify } = useApp();
  const now = useNow();
  const [profile, setProfile] = useState(null);
  const [bookings, setBookings] = useState(null);
  const [toCancel, setToCancel] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadBookings = useCallback(async () => {
    const { data } = await supabase.rpc("my_bookings");
    setBookings(data ?? []);
  }, []);

  useEffect(() => {
    supabase.from("profiles").select("first_name,last_name,phone").eq("id", session.user.id).single()
      .then(({ data }) => setProfile(data));
    loadBookings();
  }, [session.user.id, loadBookings]);

  const upcoming = useMemo(() => (bookings ?? []).filter((b) => new Date(b.ends_at) > now)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)), [bookings, now]);
  const past = useMemo(() => (bookings ?? []).filter((b) => new Date(b.ends_at) <= now), [bookings, now]);
  const next = upcoming[0];

  const doCancel = async () => {
    setCancelBusy(true);
    const { error } = await supabase.rpc("cancel_booking", { p_booking_id: toCancel.booking_id });
    setCancelBusy(false); setToCancel(null);
    if (error) return notify(errText(error));
    notify("הפגישה בוטלה. אפשר לקבוע מועד חדש.");
    loadBookings(); setRefreshKey((k) => k + 1);
  };
  const later = upcoming.slice(1).filter((b) => new Date(b.starts_at) > now);

  return (
    <div className="shell">
      <TopBar />
      <section className="hello">
        <div>
          <p className="date tnum">{fmtNow(now)}</p>
          <h1>שלום{profile ? `, ${profile.first_name} ${profile.last_name}` : ""}</h1>
        </div>
      </section>

      <div className="grid grid-2">
        <div className="grid" style={{ alignContent: "start" }}>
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
                      ? <button className="btn btn-danger btn-sm" onClick={() => setToCancel(b)}>ביטול</button>
                      : <span className="muted small">פחות מ-24 שעות</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="card">
            <div className="card-head"><h2>טיפולים קודמים</h2><span className="muted small">{past.length} פגישות</span></div>
            {bookings === null ? <div className="empty"><span className="spinner" /></div>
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
        <BookingPanel myBookings={bookings ?? []} onBooked={loadBookings} refreshKey={refreshKey} phone={profile?.phone} />
      </div>

      {toCancel && (
        <Modal onClose={() => !cancelBusy && setToCancel(null)}>
          <h2>ביטול הפגישה</h2>
          <p className="muted">אחרי הביטול השעה תתפנה, ותוכלו לקבוע מועד חדש באותו שבוע. ניתן לבטל עד 24 שעות לפני הטיפול.</p>
          <div className="summary">
            <div><span className="muted">מועד</span><strong className="tnum">{fmtFull(toCancel.starts_at)}, {fmtTime(toCancel.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(toCancel.therapist_gender)}</span><strong>{toCancel.therapist_name}</strong></div>
          </div>
          <div className="modal-actions">
            <button className="btn btn-danger" onClick={doCancel} disabled={cancelBusy}>{cancelBusy ? <span className="spinner" /> : "כן, לבטל"}</button>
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
  const cls = `btn btn-sm ${onDark ? "btn-ghost" : "btn-ghost"}`;
  return (
    <div className="share-row">
      <a className="btn btn-wa btn-sm" href={waLink(phone || "", bookingText(b))} target="_blank" rel="noopener noreferrer">
        שליחה לווטסאפ שלי
      </a>
      <div className="cal-menu">
        <button type="button" className={cls} aria-expanded={open} onClick={() => setOpen(!open)}>הוספה ליומן ▾</button>
        {open && (
          <div className="cal-pop" role="menu" onMouseLeave={() => setOpen(false)}>
            <a role="menuitem" href={googleCalendarUrl(b)} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>Google Calendar</a>
            <button role="menuitem" type="button" onClick={() => { downloadIcs(b); setOpen(false); }}>iPhone / Apple / Outlook</button>
          </div>
        )}
      </div>
    </div>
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
        <span className="small" style={{ opacity: .8 }}>{next.confirmation_sent_at ? "✓ אישור נשלח למייל" : "אישור במייל בדרך"}</span>
      </div>
      <BookingActions b={next} phone={phone} onDark />
      <div className="inline-actions" style={{ marginTop: 12 }}>
        {canCancel
          ? <button className="btn btn-ghost btn-sm" onClick={() => onCancel(next)}>ביטול הפגישה</button>
          : <span className="small" style={{ opacity: .8 }}>לביטול פחות מ-24 שעות לפני הטיפול יש ליצור קשר עם הארגון</span>}
        <a className="btn btn-ghost btn-sm" href={PAYMENT_URL} target="_blank" rel="noopener noreferrer">תשלום (לא חובה) ↗</a>
      </div>
    </section>
  );
}

function BookingPanel({ myBookings, onBooked, refreshKey, phone }) {
  const { notify } = useApp();
  const [week, setWeek] = useState(() => weekStartKey());
  const [slots, setSlots] = useState(null);
  const [therapist, setTherapist] = useState("all");
  const [type, setType] = useState("all");
  const [pick, setPick] = useState(null);
  const [pickType, setPickType] = useState("");
  const [done, setDone] = useState(null);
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
    if (error) { notify(errText(error)); load(); return; }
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
    if (error) { setBusy(false); setPick(null); setHoldUntil(null); notify(errText(error)); load(); return; }
    let mailed = true;
    try { await sendConfirmation(id); } catch { mailed = false; }
    setDone({ slot: pick, typeName: pick.treatments.find((t) => t.id === pickType)?.name, mailed });
    setBusy(false); setPick(null); setHoldUntil(null); onBooked(); load();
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
          <span className="week-label tnum">{fmtDateShort(week + "T12:00:00Z")} – {fmtDateShort(addDays(week, 6) + "T12:00:00Z")}</span>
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

      {slots === null ? <div className="empty"><span className="spinner" /></div>
        : days.length === 0 ? <div className="empty">אין שעות פנויות בשבוע הזה עדיין.</div>
        : <div className="days">
            {days.map(([key, list]) => (
              <div className="day" key={key}>
                <div className="day-head"><strong>{fmtWeekday(key + "T12:00:00Z")}</strong><span className="muted small tnum">{fmtDateShort(key + "T12:00:00Z")}</span></div>
                <div className="slot-list">
                  {list.map((s) => (
                    <button key={s.slot_id} className={`slot${s.is_mine ? " mine" : ""}`}
                      disabled={s.is_taken || hasThisWeek} onClick={() => openPick(s)}
                      aria-label={`${fmtTime(s.starts_at)} עם ${s.therapist_name}${s.is_taken ? " – תפוס" : ""}`}>
                      <span className="tnum" style={{ fontWeight: 600 }}>{fmtTime(s.starts_at)}</span>
                      <span className="who">{s.is_mine ? "שלך" : s.is_taken ? "תפוס" : s.therapist_name}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>}

      {pick && (
        <Modal onClose={() => !busy && closePick()}>
          <h2>אישור הזמנה</h2>
          <div className="hold-timer" role="timer" aria-live="off">
            <span>השעה שמורה עבורך עוד</span>
            <strong className="tnum">{Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}</strong>
          </div>
          <p className="muted">אחרי האישור יישלח אליך מייל עם פרטי הפגישה. ניתן לבטל עד 24 שעות לפני הטיפול.</p>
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
            <span className="small">אפשר לשלם עכשיו בדף התשלומים המאובטח, או בהמשך. <strong>התשלום אינו חובה</strong> לקביעת התור.</span>
            <a className="btn btn-pay btn-sm" href={PAYMENT_URL} target="_blank" rel="noopener noreferrer">לדף התשלום ↗</a>
          </div>
          <div className="modal-actions">
            <button className="btn" onClick={book} disabled={busy || (pick.treatments.length > 1 && !pickType)}>{busy ? <span className="spinner" /> : "קביעת התור"}</button>
            <button className="btn btn-ghost" onClick={closePick} disabled={busy}>חזרה</button>
          </div>
        </Modal>
      )}

      {done && (
        <Modal onClose={() => setDone(null)}>
          <h2>התור נקבע ✓</h2>
          <p className="muted">{done.mailed ? "אישור עם פרטי הפגישה נשלח למייל שלך." : "התור נשמר. אישור במייל יישלח בהמשך."}</p>
          <div className="summary">
            <div><span className="muted">מועד</span><strong className="tnum">{fmtFull(done.slot.starts_at)}, {fmtTime(done.slot.starts_at)}</strong></div>
            <div><span className="muted">{therapistWord(done.slot.therapist_gender)}</span><strong>{done.slot.therapist_name}</strong></div>
            {done.typeName && <div><span className="muted">סוג טיפול</span><strong>{done.typeName}</strong></div>}
          </div>
          <p className="small" style={{ margin: "16px 0 8px", fontWeight: 600 }}>לשמור את פרטי התור אצלך:</p>
          <BookingActions phone={phone} b={{ starts_at: done.slot.starts_at, ends_at: done.slot.ends_at, therapist_name: done.slot.therapist_name,
            therapist_gender: done.slot.therapist_gender, treatment_name: done.typeName }} />
          <div className="pay-box">
            <span className="small">רוצים לשלם כבר עכשיו? <span className="muted">(לא חובה)</span></span>
            <a className="btn btn-pay" href={PAYMENT_URL} target="_blank" rel="noopener noreferrer">לדף התשלום ↗</a>
          </div>
          <div className="modal-actions"><button className="btn btn-ghost" onClick={() => setDone(null)}>סגירה</button></div>
        </Modal>
      )}
    </section>
  );
}
