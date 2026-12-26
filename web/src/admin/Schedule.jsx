import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, fmtTime, fmtWeekday, fmtDateShort, localKey, addDays, israelToDate, shiftMonth, treatmentDays, errText, therapistWord } from "../lib.js";
import { useApp, Spinner } from "../ctx.jsx";


export default function Schedule() {
  const { notify } = useApp();
  const [therapists, setTherapists] = useState(null);
  const [types, setTypes] = useState([]);
  const [links, setLinks] = useState([]);

  const load = useCallback(async () => {
    const [t, ty, l] = await Promise.all([
      supabase.from("therapists").select("*").eq("archived", false).order("created_at"),
      supabase.from("treatment_types").select("*").eq("archived", false).order("name"),
      supabase.from("therapist_treatments").select("therapist_id, treatment_type_id"),
    ]);
    setTherapists(t.data ?? []); setTypes(ty.data ?? []); setLinks(l.data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (promise, okMsg) => {
    const { error } = await promise;
    if (error) { notify(errText(error)); return false; }
    if (okMsg) notify(okMsg);
    load(); return true;
  };

  const addTherapist = async (e) => {
    e.preventDefault();
    const form = e.currentTarget, fd = new FormData(form);
    const name = String(fd.get("name")).trim();
    if (!name) return;
    const ok = await run(supabase.from("therapists").insert({
      name, title: String(fd.get("title")).trim() || null, gender: fd.get("gender") || null }), "נוסף/ה בהצלחה");
    if (ok) form.reset();
  };
  const addType = async (e) => {
    e.preventDefault();
    const form = e.currentTarget, name = String(new FormData(form).get("type")).trim();
    if (!name) return;
    if (await run(supabase.from("treatment_types").insert({ name }), "סוג הטיפול נוסף")) form.reset();
  };
  const offers = (tid, typeId) => links.some((l) => l.therapist_id === tid && l.treatment_type_id === typeId);
  const toggleOffer = (tid, typeId) => run(offers(tid, typeId)
    ? supabase.from("therapist_treatments").delete().eq("therapist_id", tid).eq("treatment_type_id", typeId)
    : supabase.from("therapist_treatments").insert({ therapist_id: tid, treatment_type_id: typeId }));

  const activeTypes = types.filter((t) => t.active);

  // delete; when there is booking history it is archived instead (hidden everywhere, history kept)
  const removeTherapist = async (t) => {
    if (!confirm(`למחוק את ${t.name}?\nכל השעות הפנויות שלו/ה יימחקו. אם יש היסטוריית טיפולים, היא תישמר והמטפל/ת יוסר/תוסר מהרשימות.`)) return;
    const { data, error } = await supabase.rpc("admin_delete_therapist", { p_id: t.id });
    if (error) return notify(errText(error));
    notify(data === "archived" ? "הוסר/ה מהרשימות (היסטוריית הטיפולים נשמרה)" : "נמחק/ה");
    load();
  };
  const removeType = async (t) => {
    if (!confirm(`למחוק את סוג הטיפול "${t.name}"?`)) return;
    const { data, error } = await supabase.rpc("admin_delete_treatment_type", { p_id: t.id });
    if (error) return notify(errText(error));
    notify(data === "archived" ? "הוסר מהרשימות (נשמר בהיסטוריית התורים)" : "נמחק");
    load();
  };

  return (
    <div className="grid grid-2">
      <div className="grid" style={{ alignContent: "start" }}>
        <section className="card">
          <div className="card-head"><h2>סוגי טיפול</h2><span className="muted small">{activeTypes.length} פעילים</span></div>
          <form onSubmit={addType} className="inline-actions" style={{ marginBottom: 12, flexWrap: "nowrap" }}>
            <input name="type" className="input" placeholder="לדוגמה: טיפול רגשי, טיפול זוגי" maxLength={60} required aria-label="שם סוג הטיפול" />
            <button className="btn">הוספה</button>
          </form>
          {types.length === 0 ? <div className="empty">עוד לא הוגדרו סוגי טיפול.</div> : (
            <ul className="history">
              {types.map((t) => (
                <li key={t.id}>
                  <span className={t.active ? "" : "muted"} style={{ fontWeight: 600 }}>{t.name}</span>
                  <span className="inline-actions">
                    {!t.active && <span className="badge b-warn">חסום</span>}
                    <button className="btn btn-quiet btn-sm" aria-label={`${t.active ? "חסימה" : "ביטול חסימה"} של ${t.name}`} title="חסום = לא יוצג למטופלים ולא ניתן להזמין אותו"
                      onClick={() => run(supabase.from("treatment_types").update({ active: !t.active }).eq("id", t.id))}>
                      {t.active ? "חסימה" : "ביטול חסימה"}</button>
                    <button className="btn btn-danger btn-sm" aria-label={`מחיקה של ${t.name}`} onClick={() => removeType(t)}>מחיקה</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head"><h2>מטפלים</h2></div>
          <form onSubmit={addTherapist} style={{ marginBottom: 12 }}>
            <div className="row-2">
              <div className="field"><label htmlFor="tn">שם</label><input id="tn" name="name" className="input" required maxLength={80} /></div>
              <div className="field"><label htmlFor="tg">מגדר</label>
                <select id="tg" name="gender" className="input" defaultValue="" required>
                  <option value="" disabled>בחירה</option><option value="female">אישה</option><option value="male">גבר</option>
                </select></div>
            </div>
            <div className="field"><label htmlFor="tt">תפקיד (רשות)</label><input id="tt" name="title" className="input" maxLength={80} /></div>
            <button className="btn btn-block">הוספה</button>
          </form>
          {therapists === null ? <div className="empty"><Spinner /></div>
            : therapists.length === 0 ? <div className="empty">עוד לא נוספו מטפלים.</div>
            : <div className="agenda">
                {therapists.map((t) => (
                  <div key={t.id} className="therapist-card">
                    <div className="therapist-row">
                      <div>
                        <div style={{ fontWeight: 600 }}>{t.name}</div>
                        <div className="muted small">{[therapistWord(t.gender), t.title].filter(Boolean).join(" · ")}</div>
                      </div>
                      <span className="inline-actions">
                        <select className="input input-sm" value={t.gender ?? ""} aria-label={`מגדר של ${t.name}`}
                          onChange={(e) => run(supabase.from("therapists").update({ gender: e.target.value || null }).eq("id", t.id))}>
                          <option value="">מגדר לא הוגדר</option><option value="female">אישה</option><option value="male">גבר</option>
                        </select>
                        {!t.active && <span className="badge b-warn">חסום/ה</span>}
                        <button className="btn btn-quiet btn-sm" aria-label={`${t.active ? "חסימה" : "ביטול חסימה"} של ${t.name}`} title="חסימה = השעות שלו/ה לא יוצגו למטופלים ולא ניתן להזמין"
                          onClick={() => run(supabase.from("therapists").update({ active: !t.active }).eq("id", t.id))}>
                          {t.active ? "חסימה" : "ביטול חסימה"}</button>
                        <button className="btn btn-danger btn-sm" aria-label={`מחיקה של ${t.name}`} onClick={() => removeTherapist(t)}>מחיקה</button>
                      </span>
                    </div>
                    {activeTypes.length > 0 && (
                      <div className="filters" style={{ margin: "10px 0 0" }} role="group" aria-label={`סוגי טיפול של ${t.name}`}>
                        {activeTypes.map((ty) => (
                          <button key={ty.id} className="chip chip-sm" aria-pressed={offers(t.id, ty.id)} onClick={() => toggleOffer(t.id, ty.id)}>
                            {offers(t.id, ty.id) ? "✓ " : "+ "}{ty.name}</button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>}
        </section>
      </div>
      <SlotsEditor therapists={(therapists ?? []).filter((t) => t.active)} />
    </div>
  );
}

function SlotsEditor({ therapists }) {
  const { notify } = useApp();
  const today = localKey(new Date());
  const [month, setMonth] = useState(() => (treatmentDays(today.slice(0, 7)).some((k) => k > today) ? today.slice(0, 7) : shiftMonth(today.slice(0, 7), 1)));
  const open = treatmentDays(month).filter((k) => k >= today);   // days that can still get hours
  const source = treatmentDays(shiftMonth(month, -1)).at(-1);    // the last treatment day before this month
  const [therapist, setTherapist] = useState("");
  const [off, setOff] = useState([]);                            // days that were unticked
  const days = open.filter((k) => !off.includes(k)), picked = days.join();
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
      .gte("starts_at", israelToDate(month + "-01", "00:00").toISOString())
      .lt("starts_at", israelToDate(shiftMonth(month, 1) + "-01", "00:00").toISOString())
      .order("starts_at");
    setSlots(data ?? []);
  }, [therapist, month]);
  useEffect(() => { loadSlots(); }, [loadSlots]);

  const preview = useMemo(() => {
    const out = [];
    const [fh, fm] = from.split(":").map(Number), [th, tm] = to.split(":").map(Number);
    const start = fh * 60 + fm, end = th * 60 + tm, step = Number(len) + Number(gap);
    if (!(len > 0) || step <= 0) return out;
    for (const key of days) {
      for (let m = start; m + Number(len) <= end; m += step) {
        const hh = String(Math.floor(m / 60)).padStart(2, "0"), mm = String(m % 60).padStart(2, "0");
        const dt = israelToDate(key, `${hh}:${mm}`);
        if (dt > new Date()) out.push(dt.toISOString());
      }
    }
    return out;
  }, [picked, from, to, len, gap]);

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

  const copyLast = async () => {
    setBusy(true);
    const { data } = await supabase.from("slots").select("starts_at, ends_at").eq("therapist_id", therapist)
      .gte("starts_at", israelToDate(source, "00:00").toISOString()).lt("starts_at", israelToDate(addDays(source, 1), "00:00").toISOString());
    const groups = {};
    (data ?? []).forEach((s) => {
      const mins = Math.round((new Date(s.ends_at) - new Date(s.starts_at)) / 60000);
      for (const key of days) {
        const target = israelToDate(key, fmtTime(s.starts_at));
        if (target > new Date()) (groups[mins] ??= []).push(target.toISOString());
      }
    });
    let added = 0;
    for (const [mins, starts] of Object.entries(groups)) {
      const { data: n } = await supabase.rpc("admin_create_slots", { p_therapist_id: therapist, p_starts: starts, p_minutes: Number(mins) });
      added += n ?? 0;
    }
    setBusy(false);
    notify(added ? `נוספו ${added} שעות, לפי יום חמישי ${fmtDateShort(source + "T12:00:00Z")}` : "לא נמצאו שעות להעתקה");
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

  const monthName = new Intl.DateTimeFormat("he-IL", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-01T12:00:00Z"));

  if (!therapists.length) {
    return <section className="card"><h2>שעות פנויות</h2><div className="empty">הוסיפו מטפל/ת כדי להגדיר שעות.</div></section>;
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>שעות פנויות</h2>
        <div className="week-nav">
          <button className="btn btn-ghost btn-sm" aria-label="חודש קודם" onClick={() => setMonth(shiftMonth(month, -1))}>→</button>
          <span className="week-label tnum" aria-live="polite">{monthName}</span>
          <button className="btn btn-ghost btn-sm" aria-label="חודש הבא" onClick={() => setMonth(shiftMonth(month, 1))}>←</button>
        </div>
      </div>

      <div className="field"><label htmlFor="th">מטפל/ת</label>
        <select id="th" className="input" value={therapist} onChange={(e) => setTherapist(e.target.value)}>
          {therapists.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></div>

      <div className="field"><span className="label" id="days-l">ימי חמישי</span>
        <div className="weekday-picks" role="group" aria-labelledby="days-l">
          {open.map((k) => (
            <label key={k} className="tnum"><input type="checkbox" checked={!off.includes(k)}
              onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== k) : [...off, k])} />{fmtDateShort(k + "T12:00:00Z")}</label>
          ))}
          {!open.length && <span className="muted small">החודש הזה כבר עבר.</span>}
        </div></div>

      <div className="row-2">
        <div className="field"><label htmlFor="f">משעה</label><input id="f" type="time" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="t">עד שעה</label><input id="t" type="time" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field"><label htmlFor="l">אורך פגישה (דק׳)</label><input id="l" type="number" min="10" max="240" className="input" value={len} onChange={(e) => setLen(e.target.value)} /></div>
        <div className="field"><label htmlFor="g">הפסקה בין פגישות (דק׳)</label><input id="g" type="number" min="0" max="120" className="input" value={gap} onChange={(e) => setGap(e.target.value)} /></div>
      </div>

      <div className="inline-actions" style={{ marginBottom: 20 }}>
        <button className="btn" onClick={create} disabled={busy || !preview.length}>הוספת {preview.length} שעות</button>
        <button className="btn btn-ghost" onClick={copyLast} disabled={busy || !days.length}>העתקת השעות של {fmtDateShort(source + "T12:00:00Z")}</button>
      </div>

      {slots === null ? <div className="empty"><Spinner /></div>
        : byDay.length === 0 ? <div className="empty">אין שעות מוגדרות לחודש הזה.</div>
        : <div className="days">
            {byDay.map(([key, list]) => (
              <div className="day" key={key}>
                <div className="day-head"><h3>{fmtWeekday(key + "T12:00:00Z")}</h3><span className="muted small tnum">{fmtDateShort(key + "T12:00:00Z")}</span></div>
                <div className="slot-list">
                  {list.map((s) => (
                    <div key={s.id} className={`slot${s.bookings?.length ? " mine" : ""}`} style={{ cursor: "default" }}>
                      <span className="tnum" style={{ fontWeight: 600 }}>{fmtTime(s.starts_at)}</span>
                      {s.bookings?.length
                        ? <span className="who">הוזמן</span>
                        : <button className="btn btn-quiet btn-sm" style={{ padding: "2px 6px", minWidth: 28, minHeight: 28 }} aria-label={`מחיקת השעה ${fmtTime(s.starts_at)}, ${fmtWeekday(s.starts_at)}`} onClick={() => removeSlot(s)}>✕</button>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>}
    </section>
  );
}
