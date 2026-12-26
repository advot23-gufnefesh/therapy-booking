import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { addDays, fmtTime, israelToDate, isTreatmentDay, localKey, paymentLink, sendConfirmation, shiftMonth, supabase, treatmentDays, TREATMENT_DAY, weekStartKey } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, Spinner } from "../ctx.jsx";
import { HOLD_MS, PRICE_ILS, WEEKS } from "./config.js";
import { at, dayFull, dayNumber, dayShort, endedSession, errText, freeSlots, hebDate, hebDay, loadChoice, monthYear, nm, rpc, saveChoice } from "./api.js";
import { CloseButton, Dial, HeadRings, HeldFor, LoadError, Name, Sheet, useCountdown, WaLink, What, When } from "./ui.jsx";

const offers = (s, typeId) => !typeId || s.treatments.some((t) => t.id === typeId);
const unique = (pairs) => [...new Map(pairs).values()].sort((a, b) => nm(a.name).localeCompare(nm(b.name)));

// Choosing a time: for a new treatment, or (moving) a new time for one that is already paid.
export default function Booking({ moving, bookedWeeks, version, profile, onChanged, onStop, onMoved }) {
  const { notify } = useApp();
  const today = localKey(new Date()), lastDay = addDays(weekStartKey(), 7 * (WEEKS - 1) + TREATMENT_DAY);   // the last day that can be booked
  const [slots, setSlots] = useState(null);         // every free time, all weeks
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState(loadChoice); // { type: {id, name}, therapist: {id, name} }, kept on this device
  const [month, setMonth] = useState(null);         // "YYYY-MM"; null = the first month with a free day
  const [day, setDay] = useState(null);
  const [picking, setPicking] = useState(null);     // the slot that is being reserved right now
  const [pick, setPick] = useState(null);           // { slot, until }

  const load = useCallback(async () => {
    try {
      setSlots((await freeSlots(new Date(), israelToDate(addDays(weekStartKey(), 7 * WEEKS), "00:00"))).filter((s) => isTreatmentDay(localKey(s.starts_at))));
      setFailed(false);
    } catch (e) { if (!endedSession(e)) setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load, version]);

  // a treatment that is being moved keeps its type; the saved type is for new ones
  const type = moving ? (moving.treatment_type_id ? { id: moving.treatment_type_id, name: moving.treatment_name } : null) : choice.type;
  const therapist = choice.therapist;
  const choose = (change) => { const c = { ...choice, ...change }; setChoice(c); if (!moving) saveChoice(c); };   // the month and the day stay, to compare what is open

  const view = useMemo(() => {
    if (!slots) return null;
    const open = slots.filter((s) => !moving || offers(s, moving.treatment_type_id));
    const fit = open.filter((s) => offers(s, type?.id) && (!therapist || s.therapist_id === therapist.id));
    // every option is always shown; off = does not go with the other choice
    const types = unique([...(type ? [type] : []), ...open.flatMap((s) => s.treatments)].map((t) => [t.id, t]))
      .map((t) => ({ ...t, off: Boolean(therapist) && !open.some((s) => s.therapist_id === therapist.id && offers(s, t.id)) }));
    const therapists = unique([...(therapist ? [therapist] : []), ...open.map((s) => ({ id: s.therapist_id, name: s.therapist_name }))].map((t) => [t.id, t]))
      .map((t) => ({ ...t, off: !open.some((s) => s.therapist_id === t.id && offers(s, type?.id)) }));
    return { open: open.filter((s) => !bookedWeeks.includes(weekStartKey(s.starts_at))), fit: fit.filter((s) => !bookedWeeks.includes(weekStartKey(s.starts_at))), types, therapists };
  }, [slots, type?.id, therapist?.id, moving, bookedWeeks]);

  const taken = (k) => bookedWeeks.includes(weekStartKey(at(k)));   // one treatment a week, so one for each treatment day
  const first = view && (view.open[0] ? localKey(view.open[0].starts_at) : today);
  const m = month ?? (first ?? today).slice(0, 7);
  const goMonth = (to, toDay = null) => { setMonth(to); setDay(toDay); };
  const days = treatmentDays(m);
  const byDay = (k) => (view?.fit ?? []).filter((s) => localKey(s.starts_at) === k);
  const shown = day && days.includes(day) && byDay(day).length ? day : days.find((k) => byDay(k).length);

  const reserve = async (slot) => {
    if (picking) return;
    setPicking(slot.slot_id);
    try { setPick({ slot, until: new Date(await rpc("hold_slot", { p_slot_id: slot.slot_id })).getTime() }); }
    catch (e) { if (!endedSession(e)) { notify(errText(e)); load(); if (String(e.message).includes("PENDING")) onChanged(); } }
    finally { setPicking(null); }
  };
  const release = () => { supabase.rpc("release_hold", { p_slot_id: pick.slot.slot_id }).then(() => {}); setPick(null); };
  const failedPick = (e) => { if (endedSession(e)) return; setPick(null); notify(errText(e)); load(); onChanged(); };

  return (
    <section className="booking" aria-label={moving ? undefined : L("קביעת טיפול", "Book a treatment")}>
      {moving && <div className="moving-head"><HeadRings />
        <h1>{L("בחירת מועד חדש", "Choose a new time")}</h1>
        <p>{L("במקום", "Instead of")} <When b={moving} />. {L("התשלום עובר למועד החדש.", "Your payment moves to the new time.")}</p>
        <button type="button" className="btn btn-line" onClick={onStop}>{L("להשאיר את המועד הקיים", "Keep the current time")}</button>
      </div>}

      {failed && !slots ? <LoadError onRetry={() => { setFailed(false); load(); }}>{L("השעות הפנויות לא נטענו.", "The free times could not be loaded.")}</LoadError>
        : !view ? <div className="center small"><Spinner /></div> : <>
        <div className="picks">
          {!moving && <Chips label={L("סוג טיפול", "Treatment type")} value={type} list={view.types}
            onChange={(t) => choose(t?.off ? { type: pure(t), therapist: null } : { type: pure(t) })} />}
          <Chips label={L("מטפל או מטפלת", "Therapist")} value={therapist} list={view.therapists}
            onChange={(t) => choose(t?.off && !moving ? { therapist: pure(t), type: null } : { therapist: pure(t) })} />
        </div>

        <div className="week">
          <WeekArrow label={L("לחודש הקודם", "Previous month")} disabled={m <= today.slice(0, 7)} onClick={() => goMonth(shiftMonth(m, -1))} />
          <h2 aria-live="polite">{monthYear(at(days[0]))}<small>{L("ימי חמישי", "Thursdays")}</small></h2>
          <WeekArrow next label={L("לחודש הבא", "Next month")} disabled={m >= lastDay.slice(0, 7)} onClick={() => goMonth(shiftMonth(m, 1))} />
        </div>

        <div className="days" role="group" aria-label={L("בחירת יום חמישי", "Choose a Thursday")}>
          {days.map((k) => {
            const n = byDay(k).length, mine = k >= today && taken(k);
            return <button key={k} type="button" className={`day tn${mine ? " taken" : ""}`} disabled={!n} aria-pressed={n ? k === shown : undefined} onClick={() => setDay(k)}>
              <b>{dayNumber(at(k))}<small aria-hidden="true">{hebDay(at(k))}</small></b>
              {mine && <i className="dot" aria-hidden="true" />}
              <span className="sr-only">, {dayFull(at(k))}, {hebDate(at(k))}{mine ? L(", כבר נקבע לך טיפול", ", you have a treatment") : n ? "" : L(", אין שעות פנויות", ", no free times")}</span></button>;
          })}
        </div>
        {days.some((k) => k >= today && taken(k)) && <p className="dot-key" aria-hidden="true"><i className="dot" />{L("כבר נקבע לך טיפול", "You have a treatment")}</p>}

        {!shown ? <NoTimes view={view} month={m} moving={moving} mine={days.some((k) => k >= today && taken(k))} onJump={(s) => goMonth(localKey(s.starts_at).slice(0, 7), localKey(s.starts_at))}
              onClear={() => choose(moving ? { therapist: null } : { type: null, therapist: null })} />
          : <>
            <h3 aria-live="polite">{dayFull(at(shown))} <span className="heb">· {hebDate(at(shown), true)}</span></h3>
            <div className="slots">
              {byDay(shown).map((s) => (
                <button key={s.slot_id} type="button" className="slot tn" onClick={() => reserve(s)} aria-disabled={Boolean(picking)} aria-busy={picking === s.slot_id}>
                  {picking === s.slot_id ? <Spinner /> : <><b>{fmtTime(s.starts_at)}</b><span><Name>{s.therapist_name}</Name></span></>}
                </button>
              ))}
            </div>
          </>}
      </>}

      {pick && <Confirm slot={pick.slot} until={pick.until} moving={moving} type={type} profile={profile} onClose={release} onFail={failedPick}
        onExpire={() => { setPick(null); notify(errText("HOLD_EXPIRED")); load(); }} onMoved={onMoved} />}
    </section>
  );
}

// drawn for left to right; turned around in Hebrew
const WeekArrow = ({ next, label, ...p }) => (
  <button type="button" className="week-arrow" aria-label={label} title={label} {...p}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={next ? "M9 5l7 7-7 7" : "M15 5l-7 7 7 7"} /></svg>
  </button>
);

const pure = (t) => t && { id: t.id, name: t.name };

// choosing a dimmed chip works too: it clears the other row
function Chips({ label, value, list, onChange }) {
  const id = useId();
  return (
    <div className="chips-row" role="group" aria-labelledby={id}>
      <span className="chips-label" id={id}>{label}</span>
      <div className="chips">
        <button type="button" className="chip" aria-pressed={!value} onClick={() => onChange(null)}>{L("הכול", "All")}</button>
        {list.map((x) => <button key={x.id} type="button" className={`chip${x.off && x.id !== value?.id ? " off" : ""}`} aria-pressed={x.id === value?.id}
          onClick={() => onChange(x.id === value?.id ? null : x)}><Name>{x.name}</Name></button>)}
      </div>
    </div>
  );
}

const Note = ({ children, action, onAction, second }) => (
  <div className="note" role="status"><p>{children}</p>
    {onAction && <button type="button" className="btn btn-line" onClick={onAction}>{action}</button>}{second}</div>
);

// why this month has nothing to choose, and the shortest way on
function NoTimes({ view, month, moving, mine, onJump, onClear }) {
  const clear = <button type="button" className="btn btn-line" onClick={onClear}>{moving ? L("הצגת כל המטפלים", "Show all therapists") : L("הצגת כל השעות", "Show all times")}</button>;
  const of = (s) => localKey(s.starts_at).slice(0, 7);
  if (!view.open.length) return <Note>{L("כרגע אין שעות פנויות. אפשר לכתוב לנו ב", "There are no free times right now. You can message us on ")}<WaLink>{L("וואטסאפ", "WhatsApp")}</WaLink>.</Note>;
  const here = mine ? L("נוספות בחודש הזה", "left this month") : L("בחודש הזה", "this month");
  const filtered = view.open.some((s) => of(s) === month);
  const near = view.fit.find((s) => of(s) > month) ?? view.fit[0];
  if (!near) return <Note second={clear}>{L("אין שעות פנויות לפי הבחירה שלך.", "There are no free times for your choice.")}</Note>;
  const label = `${dayShort(near.starts_at)}, ${fmtTime(near.starts_at)}`;
  return <Note action={L("מעבר לשעה הזו", "Go to this time")} onAction={() => onJump(near)} second={filtered && clear}>
    {filtered ? L(`אין שעות פנויות ${here} לפי הבחירה שלך.`, `There are no free times ${here} for your choice.`) : L(`אין שעות פנויות ${here}.`, `There are no free times ${here}.`)}
    <br />{L("השעה הקרובה", "The nearest time")}: <strong className="tn">{label}</strong></Note>;
}

function Confirm({ slot, until, moving, type, profile, onClose, onExpire, onFail, onMoved }) {
  const { notify } = useApp();
  const left = useCountdown(until);
  const [busy, setBusy] = useState(false);
  const fixed = moving ? type : slot.treatments.length === 1 ? slot.treatments[0] : slot.treatments.find((t) => t.id === type?.id);
  const [typeId, setTypeId] = useState(fixed?.id ?? "");
  const mustChoose = !moving && !fixed && slot.treatments.length > 1;
  const over = useRef(onExpire); over.current = onExpire;
  useEffect(() => { if (left <= 0 && !busy) over.current(); }, [left <= 0, busy]);

  const go = async () => {
    setBusy(true);
    try {
      if (moving) {
        await rpc("reschedule_booking", { p_booking_id: moving.booking_id, p_slot_id: slot.slot_id });
        const mailed = await sendConfirmation(moving.booking_id).then(() => true, () => false);
        notify(`${L("המועד השתנה", "The time was changed")}: ${dayShort(slot.starts_at)}, ${fmtTime(slot.starts_at)}. ${mailed ? L("אישור נשלח אליך למייל.", "We emailed you a confirmation.") : L("המייל לא נשלח, אבל השינוי נשמר.", "The email was not sent, but the change is saved.")}`);
        return onMoved();
      }
      const id = await rpc("book_slot", { p_slot_id: slot.slot_id, p_treatment_type_id: typeId || null });
      window.location.href = paymentLink(id, profile);   // the same timer goes on while they pay
    } catch (e) { onFail(e); }
  };
  return (
    <Sheet onClose={onClose} locked={busy} wave>
      <Dial b={slot} part={left / HOLD_MS} />
      <h2><span className="sr-only">{moving ? L("שינוי מועד", "Change time") : L("אישור הטיפול", "Confirm the treatment")}: </span>{dayFull(slot.starts_at)}</h2>
      <p className="heb">{hebDate(slot.starts_at, true)}</p>
      <p><What b={slot} type={fixed?.name} /></p>
      {mustChoose && (
        <fieldset className="types"><legend>{L("סוג טיפול", "Treatment type")}</legend>
          {slot.treatments.map((t) => <label key={t.id}><input type="radio" name="type" value={t.id} checked={typeId === t.id} onChange={() => setTypeId(t.id)} /><span><Name>{t.name}</Name></span></label>)}
        </fieldset>)}
      {!moving && <p className="price">{L(`מחיר: ${PRICE_ILS} ₪`, `Price: ₪${PRICE_ILS}`)}</p>}
      <HeldFor left={left} />
      <button type="button" className="btn btn-main btn-block" onClick={go} disabled={busy || (mustChoose && !typeId)}>
        {busy ? <Spinner /> : moving ? L("אישור המועד החדש", "Confirm the new time") : L("מעבר לתשלום", "Continue to payment")}</button>
      <CloseButton disabled={busy}>{L("בחירת שעה אחרת", "Choose another time")}</CloseButton>
    </Sheet>
  );
}
