import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, fmtTime, fmtWeekday, fmtDateShort, localKey, addDays, israelToDate, weekStartKey, errText } from "../lib.js";
import { useApp } from "../ctx.jsx";

const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

export default function Schedule() {
  const { notify } = useApp();
  const [therapists, setTherapists] = useState(null);
  const loadT = useCallback(async () => {
    const { data } = await supabase.from("therapists").select("*").order("created_at");
    setTherapists(data ?? []);
  }, []);
  useEffect(() => { loadT(); }, [loadT]);

  const addTherapist = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get("name")).trim();
    if (!name) return;
    const { error } = await supabase.from("therapists").insert({ name, title: String(fd.get("title")).trim() || null });
    if (error) return notify(errText(error));
    e.currentTarget.reset(); loadT(); notify("המטפל/ת נוספ/ה");
  };
  const toggle = async (t) => {
    const { error } = await supabase.from("therapists").update({ active: !t.active }).eq("id", t.id);
    if (error) return notify(errText(error));
    loadT();
  };

  return (
    <div className="grid grid-2">
      <section className="card" style={{ alignSelf: "start" }}>
        <div className="card-head"><h2>מטפלים</h2></div>
        <form onSubmit={addTherapist} className="row-2" style={{ alignItems: "end", marginBottom: 12 }}>
          <div className="field" style={{ margin: 0 }}><label htmlFor="tn">שם</label><input id="tn" name="name" className="input" required maxLength={80} /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="tt">תפקיד (רשות)</label><input id="tt" name="title" className="input" maxLength={80} /></div>
          <button className="btn" style={{ gridColumn: "1 / -1" }}>הוספת מטפל/ת</button>
        </form>
        {therapists === null ? <div className="empty"><span className="spinner" /></div>
          : therapists.length === 0 ? <div className="empty">עוד לא נוספו מטפלים.</div>
          : <ul className="history">
              {therapists.map((t) => (
                <li key={t.id}>
                  <div><div style={{ fontWeight: 600 }}>{t.name}</div>{t.title && <div className="muted small">{t.title}</div>}</div>
                  <span className="inline-actions">
                    <span className={`badge ${t.active ? "b-ok" : "b-neutral"}`}>{t.active ? "פעיל/ה" : "מוסתר/ת"}</span>
                    <button className="btn btn-quiet btn-sm" onClick={() => toggle(t)}>{t.active ? "הסתרה" : "הפעלה"}</button>
                  </span>
                </li>
              ))}
            </ul>}
      </section>
      <SlotsEditor therapists={(therapists ?? []).filter((t) => t.active)} />
    </div>
  );
}

function SlotsEditor({ therapists }) {
  const { notify } = useApp();
  const [week, setWeek] = useState(() => addDays(weekStartKey(), 7));
  const [therapist, setTherapist] = useState("");
  const [days, setDays] = useState([0, 1, 2, 3, 4]);
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("17:00");
  const [len, setLen] = useState(50);
  const [gap, setGap] = useState(10);
  const [slots, setSlots] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!therapist && therapists[0]) setTherapist(therapists[0].id); }, [therapists, therapist]);

  const loadSlots = useCallback(async () => {
    if (!therapist) { setSlots([]); return; }
    const { data } = await supabase.from("slots").select("id, starts_at, ends_at, bookings(id)")
      .eq("therapist_id", therapist)
      .gte("starts_at", israelToDate(week, "00:00").toISOString())
      .lt("starts_at", israelToDate(addDays(week, 7), "00:00").toISOString())
      .order("starts_at");
    setSlots(data ?? []);
  }, [therapist, week]);
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const preview = useMemo(() => {
    const out = [];
    const [fh, fm] = from.split(":").map(Number), [th, tm] = to.split(":").map(Number);
    const start = fh * 60 + fm, end = th * 60 + tm, step = Number(len) + Number(gap);
    if (!(len > 0) || step <= 0) return out;
    for (const d of days) {
      const key = addDays(week, d);
      for (let m = start; m + Number(len) <= end; m += step) {
        const hh = String(Math.floor(m / 60)).padStart(2, "0"), mm = String(m % 60).padStart(2, "0");
        const dt = israelToDate(key, `${hh}:${mm}`);
        if (dt > new Date()) out.push(dt.toISOString());
      }
    }
    return out;
  }, [week, days, from, to, len, gap]);

  const create = async () => {
    if (!therapist || preview.length === 0) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("admin_create_slots", { p_therapist_id: therapist, p_starts: preview, p_minutes: Number(len) });
    setBusy(false);
    if (error) return notify(errText(error));
    const skipped = preview.length - data;
    notify(`נוספו ${data} שעות${skipped ? ` (${skipped} דולגו כי חופפות לשעות קיימות)` : ""}`);
    loadSlots();
  };

  const copyPrevWeek = async () => {
    setBusy(true);
    const prev = addDays(week, -7);
    const { data } = await supabase.from("slots").select("starts_at, ends_at").eq("therapist_id", therapist)
      .gte("starts_at", israelToDate(prev, "00:00").toISOString()).lt("starts_at", israelToDate(week, "00:00").toISOString());
    const groups = {};
    (data ?? []).forEach((s) => {
      const mins = Math.round((new Date(s.ends_at) - new Date(s.starts_at)) / 60000);
      const key = localKey(s.starts_at);
      const hm = fmtTime(s.starts_at);
      const target = israelToDate(addDays(key, 7), hm);
      if (target > new Date()) (groups[mins] ??= []).push(target.toISOString());
    });
    let added = 0;
    for (const [mins, starts] of Object.entries(groups)) {
      const { data: n } = await supabase.rpc("admin_create_slots", { p_therapist_id: therapist, p_starts: starts, p_minutes: Number(mins) });
      added += n ?? 0;
    }
    setBusy(false);
    notify(added ? `הועתקו ${added} שעות מהשבוע הקודם` : "לא נמצאו שעות להעתקה");
    loadSlots();
  };

  const removeSlot = async (s) => {
    if (s.bookings?.length) return notify("לא ניתן למחוק שעה שכבר הוזמנה. בטלו קודם את ההזמנה.");
    const { error } = await supabase.from("slots").delete().eq("id", s.id);
    if (error) return notify(errText(error));
    loadSlots();
  };

  const byDay = useMemo(() => {
    const m = {};
    (slots ?? []).forEach((s) => { (m[localKey(s.starts_at)] ??= []).push(s); });
    return Object.entries(m);
  }, [slots]);

  if (!therapists.length) {
    return <section className="card"><h2>שעות פנויות</h2><div className="empty">הוסיפו מטפל/ת כדי להגדיר שעות.</div></section>;
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>שעות פנויות</h2>
        <div className="week-nav">
          <button className="btn btn-ghost btn-sm" aria-label="שבוע קודם" onClick={() => setWeek(addDays(week, -7))}>→</button>
          <span className="week-label tnum">{fmtDateShort(week + "T12:00:00Z")} – {fmtDateShort(addDays(week, 6) + "T12:00:00Z")}</span>
          <button className="btn btn-ghost btn-sm" aria-label="שבוע הבא" onClick={() => setWeek(addDays(week, 7))}>←</button>
        </div>
      </div>

      <div className="field"><label htmlFor="th">מטפל/ת</label>
        <select id="th" className="input" value={therapist} onChange={(e) => setTherapist(e.target.value)}>
          {therapists.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></div>

      <div className="field"><label>ימים</label>
        <div className="weekday-picks">
          {DAY_NAMES.map((n, i) => (
            <label key={i}><input type="checkbox" checked={days.includes(i)}
              onChange={(e) => setDays(e.target.checked ? [...days, i].sort() : days.filter((d) => d !== i))} />{n}</label>
          ))}
        </div></div>

      <div className="row-2">
        <div className="field"><label htmlFor="f">משעה</label><input id="f" type="time" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="t">עד שעה</label><input id="t" type="time" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field"><label htmlFor="l">אורך פגישה (דק׳)</label><input id="l" type="number" min="10" max="240" className="input" value={len} onChange={(e) => setLen(e.target.value)} /></div>
        <div className="field"><label htmlFor="g">הפסקה בין פגישות (דק׳)</label><input id="g" type="number" min="0" max="120" className="input" value={gap} onChange={(e) => setGap(e.target.value)} /></div>
      </div>

      <div className="inline-actions" style={{ marginBottom: 20 }}>
        <button className="btn" onClick={create} disabled={busy || !preview.length}>הוספת {preview.length} שעות</button>
        <button className="btn btn-ghost" onClick={copyPrevWeek} disabled={busy}>העתקה מהשבוע הקודם</button>
      </div>

      {slots === null ? <div className="empty"><span className="spinner" /></div>
        : byDay.length === 0 ? <div className="empty">אין שעות מוגדרות לשבוע הזה.</div>
        : <div className="days">
            {byDay.map(([key, list]) => (
              <div className="day" key={key}>
                <div className="day-head"><strong>{fmtWeekday(key + "T12:00:00Z")}</strong><span className="muted small tnum">{fmtDateShort(key + "T12:00:00Z")}</span></div>
                <div className="slot-list">
                  {list.map((s) => (
                    <div key={s.id} className={`slot${s.bookings?.length ? " mine" : ""}`} style={{ cursor: "default" }}>
                      <span className="tnum" style={{ fontWeight: 600 }}>{fmtTime(s.starts_at)}</span>
                      {s.bookings?.length
                        ? <span className="who">הוזמן</span>
                        : <button className="btn btn-quiet btn-sm" style={{ padding: "2px 6px" }} aria-label="מחיקת שעה" onClick={() => removeSlot(s)}>✕</button>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>}
    </section>
  );
}
