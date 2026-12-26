import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, fmtTime, fmtDate, fmtFull, fmtDateShort, localKey, addDays, israelToDate, phoneDisplay, waLink,
  errText, sendConfirmation, sendCancelAlert, fmtWeekday, isTreatmentDay, shiftMonth, treatmentDays, TREATMENT_DAY, weekStartKey } from "../lib.js";
import { useApp, TopBar, Modal, Spinner, useTitle } from "../ctx.jsx";
import Schedule from "./Schedule.jsx";

const ATT = { attended: ["הגיע/ה", "b-ok"], no_show: ["לא הגיע/ה", "b-bad"], pending: ["טרם סומן", "b-neutral"] };
const TABS = [["calendar", "יומן"], ["bookings", "הזמנות"], ["clients", "מטופלים"], ["schedule", "שעות ומטפלים"]];

export default function Admin() {
  const [tab, setTab] = useState(() => sessionStorage.getItem("admin-tab") || "calendar");
  const choose = (t) => { setTab(t); try { sessionStorage.setItem("admin-tab", t); } catch {} };
  useTitle(`${TABS.find(([id]) => id === tab)?.[1] ?? "ניהול"} - ניהול תורים`);
  return (
    <div className="shell">
      <TopBar title="ניהול תורים" onHome={() => choose("calendar")}><ChangePassword /></TopBar>
      <nav className="tabs" aria-label="תפריט ראשי">
        {TABS.map(([id, label]) => (
          <button key={id} className="tab" aria-current={tab === id ? "page" : undefined} onClick={() => choose(id)}>{label}</button>
        ))}
      </nav>
      <main id="main" tabIndex={-1}>
      <h1 className="sr-only">ניהול תורים – {TABS.find(([id]) => id === tab)?.[1]}</h1>
      <RefundAlerts />
      {tab === "calendar" && <CalendarTab />}
      {tab === "bookings" && <BookingsTab />}
      {tab === "clients" && <ClientsTab />}
      {tab === "schedule" && <Schedule />}
      </main>
    </div>
  );
}

// ------------------------------------------------------------------ cancellations → refunds
// Lists cancelled paid bookings that still need a refund, and pops up an alert when a new one arrives.
function RefundAlerts() {
  const { notify } = useApp();
  const [rows, setRows] = useState([]);
  const [popup, setPopup] = useState(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from("cancellations")
      .select("id, first_name, last_name, phone, starts_at, therapist_name, treatment_name, paid_at, payment_amount, payment_method, cancelled_by, cancelled_at")
      .eq("refund_status", "pending").not("paid_at", "is", null).order("cancelled_at", { ascending: false });
    const list = data ?? [];
    setRows(list);
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem("advot-seen-cancellations") || "[]"); } catch {}
    const fresh = list.filter((c) => !seen.includes(c.id) && c.cancelled_by === "client");
    if (fresh.length) {
      setPopup(fresh);
      try { localStorage.setItem("advot-seen-cancellations", JSON.stringify([...seen, ...fresh.map((c) => c.id)].slice(-300))); } catch {}
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("אדוות – טיפול בוטל", { body: `${fresh[0].first_name} ${fresh[0].last_name} ביטל/ה טיפול. יש להחזיר תשלום.` });
      }
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    const vis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [load]);

  const setStatus = async (c, status) => {
    const { error } = await supabase.rpc("admin_set_refund", { p_id: c.id, p_status: status });
    if (error) return notify(errText(error));
    notify(status === "refunded" ? "סומן שההחזר בוצע" : "סומן שלא נדרש החזר");
    load();
  };
  const paid = (c) => (c.payment_amount ? `₪${c.payment_amount}` : "שולם") + (c.payment_method === "manual" ? " (ידני)" : "");

  return (
    <>
      {rows.length > 0 && (
        <section className="card refund-card" role="region" aria-label="החזרים ממתינים">
          <div className="card-head">
            <h2>⚠ ביטולים שממתינים להחזר תשלום</h2>
            <span className="inline-actions">
              {"Notification" in window && Notification.permission === "default" && (
                <button className="btn btn-quiet btn-sm" onClick={() => Notification.requestPermission()}>הפעלת התראות בדפדפן</button>
              )}
              <span className="badge b-bad tnum">{rows.length}</span>
            </span>
          </div>
          <ul className="history refund-list">
            {rows.map((c) => (
              <li key={c.id}>
                <div>
                  <div style={{ fontWeight: 600 }}>{c.first_name} {c.last_name} · <span className="tnum">{phoneDisplay(c.phone)}</span></div>
                  <div className="muted small">טיפול {fmtDateShort(c.starts_at)} {fmtTime(c.starts_at)} · {c.therapist_name} · {paid(c)} ·
                    {c.cancelled_by === "admin" ? " בוטל ע״י מנהל" : " בוטל ע״י המטופל/ת"} ב-{fmtDateShort(c.cancelled_at)}</div>
                </div>
                <span className="inline-actions">
                  <button className="btn btn-sm" onClick={() => setStatus(c, "refunded")}>הוחזר ✓</button>
                  <button className="btn btn-quiet btn-sm" onClick={() => setStatus(c, "not_needed")}>לא נדרש</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {popup && (
        <Modal onClose={() => setPopup(null)}>
          <h2>טיפול בוטל – יש להחזיר תשלום</h2>
          {popup.map((c) => (
            <div className="summary" key={c.id} style={{ marginTop: 10 }}>
              <div><span className="muted">מטופל/ת</span><strong>{c.first_name} {c.last_name}</strong></div>
              <div><span className="muted">טלפון</span><strong className="tnum">{phoneDisplay(c.phone)}</strong></div>
              <div><span className="muted">מועד שבוטל</span><strong className="tnum">{fmtFull(c.starts_at)}, {fmtTime(c.starts_at)}</strong></div>
              <div><span className="muted">תשלום</span><strong>{paid(c)}</strong></div>
            </div>
          ))}
          <p className="muted small" style={{ marginTop: 12 }}>תזכורת: לבצע החזר ב-Peach, ואז לסמן "הוחזר" ברשימת הביטולים.</p>
          <div className="modal-actions"><button className="btn" onClick={() => setPopup(null)}>הבנתי</button></div>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------------ shared
function useBookings(fromKey, toKey) {
  const [rows, setRows] = useState(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("admin_bookings", {
      p_from: israelToDate(fromKey, "00:00").toISOString(), p_to: israelToDate(toKey, "00:00").toISOString() });
    setRows(error ? [] : data);
  }, [fromKey, toKey]);
  useEffect(() => { load(); }, [load]);
  return [rows, load, setRows];
}

function AttendanceToggle({ row, onChange }) {
  const { notify } = useApp();
  const set = async (v) => {
    const prev = row.attendance;
    onChange(v);
    const { error } = await supabase.from("bookings").update({ attendance: v }).eq("id", row.booking_id);
    if (error) { onChange(prev); notify(errText(error)); }
  };
  const future = new Date(row.starts_at) > new Date();
  return (
    <div className="seg" role="group" aria-label={`נוכחות – ${row.first_name} ${row.last_name}`}>
      <button className="a" aria-pressed={row.attendance === "attended"} disabled={future} onClick={() => set("attended")}>הגיע/ה</button>
      <button className="n" aria-pressed={row.attendance === "no_show"} disabled={future} onClick={() => set("no_show")}>לא הגיע/ה</button>
      <button className="p" aria-pressed={row.attendance === "pending"} aria-label="לא סומן" onClick={() => set("pending")}>—</button>
    </div>
  );
}

function MailCell({ row, onSent }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await sendConfirmation(row.booking_id, true); notify("המייל נשלח"); onSent(); }
    catch { notify("שליחת המייל נכשלה"); }
    setBusy(false);
  };
  return (
    <span className="inline-actions">
      {row.confirmation_sent_at
        ? <span className="badge b-ok" title={new Date(row.confirmation_sent_at).toLocaleString("he-IL")}>נשלח</span>
        : <span className="badge b-warn">לא נשלח</span>}
      <button className="btn btn-quiet btn-sm" onClick={send} disabled={busy}>{row.confirmation_sent_at ? "שליחה חוזרת" : "שליחה"}</button>
    </span>
  );
}

// payment status; a pending booking can be marked paid by hand (cash, transfer, unmatched Peach payment)
function PayCell({ row, onChange }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  if (row.status === "confirmed") {
    return (
      <div className="pay-status">
        <span className="badge b-ok" title={row.paid_at ? new Date(row.paid_at).toLocaleString("he-IL") : ""}>
          {row.payment_method === "manual" ? "שולם (סומן ידנית)" : row.payment_amount ? `שולם ₪${row.payment_amount}` : "שולם"}
        </span>
        <MailCell row={row} onSent={onChange} />
      </div>
    );
  }
  const markPaid = async () => {
    if (!confirm(`לסמן שהתור של ${row.first_name} ${row.last_name} שולם? התור ייקבע וישלח אליו/ה מייל אישור.`)) return;
    setBusy(true);
    const { error } = await supabase.rpc("admin_mark_paid", { p_booking_id: row.booking_id });
    if (error) { setBusy(false); return notify(errText(error)); }
    try { await sendConfirmation(row.booking_id, true); notify("סומן כשולם ומייל אישור נשלח"); }
    catch { notify("סומן כשולם, אבל שליחת המייל נכשלה"); }
    setBusy(false); onChange();
  };
  return (
    <div className="pay-status">
      {row.payment_reported_at
        ? <span className="badge b-warn" title="אישור התשלום נשלח למייל של הארגון. כדאי לוודא ב-Peach לפני הסימון.">דווח ששולם · שמור עד {fmtDateShort(row.payment_expires_at)} {fmtTime(row.payment_expires_at)}</span>
        : <span className="badge b-warn" title={`שמור עד ${fmtTime(row.payment_expires_at)}`}>ממתין לתשלום עד {fmtTime(row.payment_expires_at)}</span>}
      <button className="btn btn-quiet btn-sm" onClick={markPaid} disabled={busy}>סימון כשולם</button>
    </div>
  );
}

// Peach payments that could not be attached to a booking (e.g. paid after the 15 minutes ran out)
function PaymentIssues() {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    supabase.from("payment_events").select("id, booking_id, outcome, amount, payer_email, created_at")
      .in("outcome", ["not_found", "conflict"]).gte("created_at", new Date(Date.now() - 30 * 86400000).toISOString())
      .order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => setRows(data ?? []));
  }, []);
  if (!rows.length) return null;
  return (
    <section className="card" style={{ borderColor: "var(--warn)" }}>
      <div className="card-head"><h2>תשלומים שדורשים בדיקה</h2><span className="muted small">30 הימים האחרונים</span></div>
      <p className="muted small">תשלומים שהתקבלו ב-Peach אבל התור שלהם כבר לא היה שמור (למשל שולם אחרי שזמן השמירה עבר). כדאי ליצור קשר עם המשלם/ת לקביעת תור או להחזר.</p>
      <ul className="history">
        {rows.map((e) => (
          <li key={e.id}>
            <div><strong className="tnum">{fmtDateShort(e.created_at)} · {fmtTime(e.created_at)}</strong>
              <div className="muted small">{e.payer_email ?? "—"}{e.amount ? ` · ₪${e.amount}` : ""}</div></div>
            <span className="badge b-warn">{e.outcome === "conflict" ? "התנגשות" : "ללא תור"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WhatsApp({ phone, name, when }) {
  const text = when ? `שלום ${name}, תזכורת לפגישה שלך ב${fmtFull(when)} בשעה ${fmtTime(when)}.` : `שלום ${name}, `;
  return <a className="btn btn-wa btn-sm" aria-label={`WhatsApp אל ${name}`} href={waLink(phone, text)} target="_blank" rel="noopener noreferrer">WhatsApp</a>;
}

// ------------------------------------------------------------------ calendar

function CalendarTab() {
  const today = localKey(new Date());
  const nearest = isTreatmentDay(today) ? today : [0, 7].map((n) => addDays(weekStartKey(), n + TREATMENT_DAY)).find((k) => k > today);
  const [month, setMonth] = useState(nearest.slice(0, 7));
  const [selected, setSelected] = useState(nearest);
  const [rows, , setRows] = useBookings(month + "-01", shiftMonth(month, 1) + "-01");

  const byDay = useMemo(() => {
    const m = {};
    (rows ?? []).forEach((r) => { (m[localKey(r.starts_at)] ??= []).push(r); });
    return m;
  }, [rows]);

  const stats = useMemo(() => {
    const confirmed = (rows ?? []).filter((r) => r.status === "confirmed");
    const past = confirmed.filter((r) => localKey(r.starts_at).startsWith(month) && new Date(r.starts_at) < new Date());
    const att = past.filter((r) => r.attendance === "attended").length;
    const ns = past.filter((r) => r.attendance === "no_show").length;
    const monthRows = confirmed.filter((r) => localKey(r.starts_at).startsWith(month));
    return { total: monthRows.length, att, ns, unmarked: past.length - att - ns,
      rate: att + ns ? Math.round((att / (att + ns)) * 100) : null };
  }, [rows, month]);

  // the treatment days of the month, and any other day that has an appointment, so that none is ever hidden
  const days = [...new Set([...treatmentDays(month), ...Object.keys(byDay).filter((k) => k.startsWith(month))])].sort();
  const go = (to) => { const list = treatmentDays(to); setMonth(to); setSelected(list.find((k) => k >= today) ?? list[0]); };
  const monthName = new Intl.DateTimeFormat("he-IL", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-01T12:00:00Z"));
  const updateRow = (id, v) => setRows((rs) => rs.map((r) => (r.booking_id === id ? { ...r, attendance: v } : r)));
  const dayRows = byDay[selected] ?? [];

  return (
    <>
      <div className="kpis">
        <div className="kpi"><div className="eyebrow">פגישות החודש</div><div className="v tnum">{stats.total}</div></div>
        <div className="kpi"><div className="eyebrow">הגיעו</div><div className="v tnum" style={{ color: "var(--ok)" }}>{stats.att}</div></div>
        <div className="kpi"><div className="eyebrow">לא הגיעו</div><div className="v tnum" style={{ color: "var(--bad)" }}>{stats.ns}</div></div>
        <div className="kpi"><div className="eyebrow">אחוז הגעה</div><div className="v tnum">{stats.rate === null ? "—" : `${stats.rate}%`}</div>
          {stats.unmarked > 0 && <div className="muted small">{stats.unmarked} פגישות עבר לא סומנו</div>}</div>
      </div>

      <section className="card">
        <div className="card-head">
          <h2 aria-live="polite">ימי חמישי, {monthName}</h2>
          <div className="week-nav">
            <button className="btn btn-ghost btn-sm" aria-label="חודש קודם" onClick={() => go(shiftMonth(month, -1))}>→</button>
            <button className="btn btn-ghost btn-sm" onClick={() => { setMonth(nearest.slice(0, 7)); setSelected(nearest); }}>הקרוב</button>
            <button className="btn btn-ghost btn-sm" aria-label="חודש הבא" onClick={() => go(shiftMonth(month, 1))}>←</button>
          </div>
        </div>
        <div className="cal" style={{ "--cols": days.length }}>
          {days.map((key) => {
            const evs = byDay[key] ?? [];
            const cls = ["cal-cell", key === today && "today", key === selected && "sel"].filter(Boolean).join(" ");
            return (
              <button key={key} className={cls} onClick={() => setSelected(key)}
                aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}>
                <span className="cal-num tnum">{fmtDate(key + "T12:00:00Z").split(" ")[0]}{!isTreatmentDay(key) && <small>{fmtWeekday(key + "T12:00:00Z")}</small>}<span className="sr-only"> {fmtDate(key + "T12:00:00Z").split(" ").slice(1).join(" ")}, {evs.length === 1 ? "פגישה אחת" : evs.length ? `${evs.length} פגישות` : "אין פגישות"}</span></span>
                {evs.length > 0 && <span className="dot-count tnum" aria-hidden="true">{evs.length}</span>}
                {evs.slice(0, 8).map((r) => (
                  <span key={r.booking_id} className={`ev ${r.status === "confirmed" ? r.attendance : "unpaid"}`}>{fmtTime(r.starts_at)} {r.first_name}</span>
                ))}
                {evs.length > 8 && <span className="ev-more">+{evs.length - 8} נוספות</span>}
              </button>
            );
          })}
        </div>
      </section>

      <section className="card day-detail">
        <div className="card-head"><h2>{fmtFull(selected + "T12:00:00Z")}</h2><span className="muted small">{dayRows.length} פגישות</span></div>
        {rows === null ? <div className="empty"><Spinner /></div>
          : dayRows.length === 0 ? <div className="empty">אין פגישות ביום הזה.</div>
          : <div className="agenda">
              {dayRows.map((r) => (
                <div className="agenda-item" key={r.booking_id}>
                  <div><div className="time tnum">{fmtTime(r.starts_at)}–{fmtTime(r.ends_at)}</div><div className="muted small">{r.therapist_name}</div>{r.treatment_name && <span className="type-tag">{r.treatment_name}</span>}</div>
                  <div>
                    <div style={{ fontWeight: 600 }}>{r.first_name} {r.last_name}</div>
                    <div className="muted small tnum" dir="ltr" style={{ textAlign: "right" }}>{phoneDisplay(r.phone)}</div>
                    {r.status !== "confirmed" && <span className="badge b-warn">ממתין לתשלום</span>}
                  </div>
                  <div className="inline-actions">
                    {r.status === "confirmed" && <AttendanceToggle row={r} onChange={(v) => updateRow(r.booking_id, v)} />}
                    <WhatsApp phone={r.phone} name={r.first_name} when={r.starts_at} />
                  </div>
                </div>
              ))}
            </div>}
      </section>
    </>
  );
}

// ------------------------------------------------------------------ bookings list
function BookingsTab() {
  const { notify } = useApp();
  const today = localKey(new Date());
  const [range, setRange] = useState("upcoming");
  const [from, to] = range === "upcoming" ? [today, addDays(today, 70)] : [addDays(today, -60), addDays(today, 1)];
  const [rows, load, setRows] = useBookings(from, to);
  const list = range === "upcoming" ? rows : rows && [...rows].reverse();

  const remove = async (r) => {
    const paidNote = r.status === "confirmed" ? "\nהביטול יירשם ברשימת ההחזרים, כדי לא לשכוח להחזיר את התשלום." : "";
    if (!confirm(`לבטל את הפגישה של ${r.first_name} ${r.last_name} ב${fmtDate(r.starts_at)} ${fmtTime(r.starts_at)}?${paidNote}`)) return;
    const { data: cancellationId, error } = await supabase.rpc("admin_cancel_booking", { p_booking_id: r.booking_id });
    if (error) return notify(errText(error));
    sendCancelAlert(cancellationId);
    notify("הפגישה בוטלה"); load();
  };

  return (
    <>
    <PaymentIssues />
    <section className="card">
      <div className="card-head">
        <h2>הזמנות</h2>
        <div className="filters" style={{ margin: 0 }}>
          <button className="chip" aria-pressed={range === "upcoming"} onClick={() => setRange("upcoming")}>קרובות</button>
          <button className="chip" aria-pressed={range === "past"} onClick={() => setRange("past")}>60 הימים האחרונים</button>
        </div>
      </div>
      {list === null ? <div className="empty"><Spinner /></div>
        : list.length === 0 ? <div className="empty">אין הזמנות בטווח הזה.</div>
        : <div className="table-wrap"><table className="t">
            <thead><tr><th>מועד</th><th>מטופל/ת</th><th>מטפל/ת וסוג טיפול</th><th>תשלום ומייל אישור</th><th>נוכחות</th><th><span className="sr-only">פעולות</span></th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.booking_id}>
                  <td className="tnum" style={{ whiteSpace: "nowrap" }}>{fmtDateShort(r.starts_at)} · {fmtTime(r.starts_at)}</td>
                  <td><div style={{ fontWeight: 600 }}>{r.first_name} {r.last_name}</div><div className="muted small tnum">{phoneDisplay(r.phone)}</div></td>
                  <td>{r.therapist_name}{r.treatment_name && <div><span className="type-tag">{r.treatment_name}</span></div>}</td>
                  <td><PayCell row={r} onChange={load} /></td>
                  <td>{r.status === "confirmed" && <AttendanceToggle row={r} onChange={(v) => setRows((rs) => rs.map((x) => (x.booking_id === r.booking_id ? { ...x, attendance: v } : x)))} />}</td>
                  <td className="actions">
                    <span className="inline-actions">
                      <WhatsApp phone={r.phone} name={r.first_name} when={r.starts_at} />
                      {new Date(r.starts_at) > new Date() && <button className="btn btn-danger btn-sm" aria-label={`ביטול הפגישה של ${r.first_name} ${r.last_name}`} onClick={() => remove(r)}>ביטול</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>}
    </section>
    </>
  );
}

// ------------------------------------------------------------------ clients
function ClientsTab() {
  const { notify } = useApp();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [toDelete, setToDelete] = useState(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => supabase.rpc("admin_clients").then(({ data }) => setRows(data ?? [])), []);
  useEffect(() => { load(); }, [load]);

  const remove = async () => {
    setBusy(true);
    const { error } = await supabase.functions.invoke("admin-delete-client", { body: { client_id: toDelete.id } });
    setBusy(false);
    if (error) return notify("המחיקה נכשלה. נסו שוב.");
    notify(`${toDelete.first_name} ${toDelete.last_name} נמחק/ה מהמערכת`);
    setToDelete(null); load();
  };
  const list = (rows ?? []).filter((r) => {
    const s = q.trim().toLowerCase();
    return !s || `${r.first_name} ${r.last_name} ${r.email} ${phoneDisplay(r.phone)}`.toLowerCase().includes(s);
  });

  return (
    <section className="card">
      <div className="card-head">
        <div><h2>מטופלים רשומים</h2><p className="muted small" style={{ marginTop: 4 }}>{rows?.length ?? 0} רשומים</p></div>
        <input className="input search" type="search" aria-label="חיפוש לפי שם, טלפון או מייל" placeholder="חיפוש לפי שם, טלפון או מייל" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {rows === null ? <div className="empty"><Spinner /></div>
        : list.length === 0 ? <div className="empty">לא נמצאו מטופלים.</div>
        : <div className="table-wrap"><table className="t">
            <thead><tr><th>שם</th><th>טלפון</th><th>אימייל</th><th>פגישה הבאה</th><th>פגישות</th><th>הגעה</th><th><span className="sr-only">פעולות</span></th></tr></thead>
            <tbody>
              {list.map((r) => {
                const marked = Number(r.attended) + Number(r.no_show);
                const rate = marked ? Math.round((Number(r.attended) / marked) * 100) : null;
                return (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.first_name} {r.last_name}</td>
                    <td className="tnum" dir="ltr" style={{ textAlign: "right" }}>{phoneDisplay(r.phone)}</td>
                    <td className="small" dir="ltr" style={{ textAlign: "right" }}>{r.email}</td>
                    <td className="tnum">{r.next_at ? `${fmtDateShort(r.next_at)} · ${fmtTime(r.next_at)}` : <span className="muted">—</span>}</td>
                    <td className="tnum">{r.total}</td>
                    <td>{rate === null ? <span className="muted">—</span> : (
                      <span className="inline-actions"><span className="bar" aria-hidden="true"><span style={{ width: `${rate}%` }} /></span><span className="tnum small">{rate}%</span></span>
                    )}</td>
                    <td className="actions">
                      <span className="inline-actions">
                        <WhatsApp phone={r.phone} name={r.first_name} />
                        <button className="btn btn-danger btn-sm" aria-label={`מחיקה של ${r.first_name} ${r.last_name}`} onClick={() => { setConfirmText(""); setToDelete(r); }}>מחיקה</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>}

      {toDelete && (
        <Modal onClose={() => !busy && setToDelete(null)}>
          <h2>מחיקת מטופל/ת</h2>
          <p className="muted">הפעולה <strong>סופית ואי אפשר לבטל אותה.</strong> יימחקו החשבון, פרטי הקשר וכל ההזמנות וההיסטוריה של המטופל/ת.</p>
          <div className="summary">
            <div><span className="muted">שם</span><strong>{toDelete.first_name} {toDelete.last_name}</strong></div>
            <div><span className="muted">טלפון</span><strong className="tnum" dir="ltr">{phoneDisplay(toDelete.phone)}</strong></div>
            <div><span className="muted">פגישות במערכת</span><strong className="tnum">{toDelete.total}</strong></div>
            {toDelete.next_at && <div><span className="muted">פגישה קרובה</span><strong className="tnum">{fmtDateShort(toDelete.next_at)} · {fmtTime(toDelete.next_at)}</strong></div>}
          </div>
          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="del-confirm">לאישור, הקלידו את המילה <strong>מחיקה</strong></label>
            <input id="del-confirm" className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
          </div>
          <div className="modal-actions">
            <button className="btn btn-danger" onClick={remove} disabled={busy || confirmText.trim() !== "מחיקה"}>{busy ? <Spinner /> : "מחיקה לצמיתות"}</button>
            <button className="btn btn-ghost" onClick={() => setToDelete(null)} disabled={busy}>ביטול</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ password
function ChangePassword() {
  const { notify } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const pw = String(fd.get("pw")), pw2 = String(fd.get("pw2"));
    if (pw.length < 10) return setError("הסיסמה צריכה להכיל לפחות 10 תווים.");
    if (pw !== pw2) return setError("הסיסמאות אינן תואמות.");
    setBusy(true); setError("");
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message.includes("different") ? "הסיסמה החדשה זהה לישנה." : "שינוי הסיסמה נכשל. נסו שוב.");
    setOpen(false); notify("הסיסמה עודכנה");
  };
  return (
    <>
      <button className="btn btn-quiet btn-sm" onClick={() => { setError(""); setOpen(true); }}>שינוי סיסמה</button>
      {open && (
        <Modal onClose={() => !busy && setOpen(false)}>
          <form onSubmit={submit}>
            <h2>שינוי סיסמה</h2>
            <p className="muted" style={{ marginBottom: 14 }}>לפחות 10 תווים. מומלץ לשלב אותיות, מספרים וסימנים.</p>
            {error && <div className="alert alert-bad" role="alert">{error}</div>}
            <div className="field"><label htmlFor="pw">סיסמה חדשה</label>
              <input id="pw" name="pw" type="password" className="input" dir="ltr" autoComplete="new-password" required minLength={10} /></div>
            <div className="field"><label htmlFor="pw2">אימות סיסמה</label>
              <input id="pw2" name="pw2" type="password" className="input" dir="ltr" autoComplete="new-password" required minLength={10} /></div>
            <div className="modal-actions">
              <button className="btn" disabled={busy}>{busy ? <Spinner /> : "שמירה"}</button>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} disabled={busy}>ביטול</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
