import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, fmtTime, fmtDate, fmtFull, fmtNow, fmtWeekday, fmtDateShort, localKey, weekStartKey, addDays,
  israelToDate, daysUntil, errText, sendConfirmation } from "../lib.js";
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

  const loadBookings = useCallback(async () => {
    const { data } = await supabase.rpc("my_bookings");
    setBookings(data ?? []);
  }, []);

  useEffect(() => {
    supabase.from("profiles").select("first_name,last_name").eq("id", session.user.id).single()
      .then(({ data }) => setProfile(data));
    loadBookings();
  }, [session.user.id, loadBookings]);

  const upcoming = useMemo(() => (bookings ?? []).filter((b) => new Date(b.ends_at) > now)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)), [bookings, now]);
  const past = useMemo(() => (bookings ?? []).filter((b) => new Date(b.ends_at) <= now), [bookings, now]);
  const next = upcoming[0];

  const cancel = async (b) => {
    if (!confirm(`לבטל את הפגישה ב${fmtWeekday(b.starts_at)} ${fmtDate(b.starts_at)} בשעה ${fmtTime(b.starts_at)}?`)) return;
    const { error } = await supabase.rpc("cancel_booking", { p_booking_id: b.booking_id });
    if (error) return notify(errText(error));
    notify("הפגישה בוטלה");
    loadBookings();
  };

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
          <NextCard next={next} onCancel={cancel} />
          <section className="card">
            <div className="card-head"><h2>טיפולים קודמים</h2><span className="muted small">{past.length} פגישות</span></div>
            {bookings === null ? <div className="empty"><span className="spinner" /></div>
              : past.length === 0 ? <div className="empty">עוד אין טיפולים קודמים.</div>
              : <ul className="history">
                  {past.map((b) => (
                    <li key={b.booking_id}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{fmtDate(b.starts_at)} · <span className="tnum">{fmtTime(b.starts_at)}</span></div>
                        <div className="muted small">{b.therapist_name}</div>
                      </div>
                      <span className={`badge ${ATT[b.attendance][1]}`}>{ATT[b.attendance][0]}</span>
                    </li>
                  ))}
                </ul>}
          </section>
        </div>
        <BookingPanel myBookings={bookings ?? []} onBooked={loadBookings} />
      </div>
    </div>
  );
}

function NextCard({ next, onCancel }) {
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
        <span className="tnum">{fmtTime(next.starts_at)}–{fmtTime(next.ends_at)} · {next.therapist_name}</span>
        <span className="small" style={{ opacity: .8 }}>{next.confirmation_sent_at ? "✓ אישור נשלח למייל" : "אישור במייל בדרך"}</span>
      </div>
      {canCancel && <button className="btn btn-ghost btn-sm" style={{ marginTop: 16 }} onClick={() => onCancel(next)}>ביטול הפגישה</button>}
    </section>
  );
}

function BookingPanel({ myBookings, onBooked }) {
  const { notify } = useApp();
  const [week, setWeek] = useState(() => weekStartKey());
  const [slots, setSlots] = useState(null);
  const [therapist, setTherapist] = useState("all");
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const thisWeek = weekStartKey();

  const load = useCallback(async () => {
    setSlots(null);
    const from = israelToDate(week, "00:00"), to = israelToDate(addDays(week, 7), "00:00");
    const { data, error } = await supabase.rpc("get_week_slots", { p_from: from.toISOString(), p_to: to.toISOString() });
    setSlots(error ? [] : data);
  }, [week]);
  useEffect(() => { load(); }, [load]);

  const hasThisWeek = myBookings.some((b) => weekStartKey(b.starts_at) === week);
  const therapists = useMemo(() => [...new Map((slots ?? []).map((s) => [s.therapist_id, s.therapist_name])).entries()], [slots]);
  const days = useMemo(() => {
    const m = new Map();
    for (let i = 0; i < 7; i++) m.set(addDays(week, i), []);
    (slots ?? []).filter((s) => therapist === "all" || s.therapist_id === therapist)
      .forEach((s) => m.get(localKey(s.starts_at))?.push(s));
    return [...m.entries()].filter(([, list]) => list.length);
  }, [slots, week, therapist]);

  const book = async () => {
    setBusy(true);
    const { data: id, error } = await supabase.rpc("book_slot", { p_slot_id: pick.slot_id });
    if (error) { setBusy(false); setPick(null); notify(errText(error)); load(); return; }
    try { await sendConfirmation(id); notify("התור נקבע ואישור נשלח למייל שלך"); }
    catch { notify("התור נקבע. שליחת המייל תתבצע בהמשך."); }
    setBusy(false); setPick(null); onBooked(); load();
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
                      disabled={s.is_taken || hasThisWeek} onClick={() => setPick(s)}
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
        <Modal onClose={() => !busy && setPick(null)}>
          <h2>אישור הזמנה</h2>
          <p className="muted">אחרי האישור יישלח אליך מייל עם פרטי הפגישה.</p>
          <div className="summary">
            <div><span className="muted">יום</span><strong>{fmtFull(pick.starts_at)}</strong></div>
            <div><span className="muted">שעה</span><strong className="tnum">{fmtTime(pick.starts_at)}–{fmtTime(pick.ends_at)}</strong></div>
            <div><span className="muted">מטפל/ת</span><strong>{pick.therapist_name}</strong></div>
          </div>
          <div className="modal-actions">
            <button className="btn" onClick={book} disabled={busy}>{busy ? <span className="spinner" /> : "קביעת התור"}</button>
            <button className="btn btn-ghost" onClick={() => setPick(null)} disabled={busy}>חזרה</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
