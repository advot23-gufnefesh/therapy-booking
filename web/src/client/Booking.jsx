import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { addDays, fmtTime, israelToDate, localKey, paymentLink, sendConfirmation, supabase, weekStartKey } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, Spinner } from "../ctx.jsx";
import { HOLD_MS, PRICE_ILS, WEEKS } from "./config.js";
import { at, dayFull, dayLetter, dayMonth, dayNumber, dayShort, endedSession, errText, freeSlots, hebDate, hebDay, loadChoice, nm, rpc, saveChoice } from "./api.js";
import { CloseButton, Dial, HeadRings, HeldFor, LoadError, Name, Sheet, useCountdown, WaLink, What, When } from "./ui.jsx";

const offers = (s, typeId) => !typeId || s.treatments.some((t) => t.id === typeId);
const unique = (pairs) => [...new Map(pairs).values()].sort((a, b) => nm(a.name).localeCompare(nm(b.name)));

// Choosing a time: for a new treatment, or (moving) a new time for one that is already paid.
export default function Booking({ moving, bookedWeeks, version, profile, onChanged, onStop, onMoved }) {
  const { notify } = useApp();
  const thisWeek = weekStartKey(), lastWeek = addDays(thisWeek, 7 * (WEEKS - 1));
  const [slots, setSlots] = useState(null);         // every free time, all weeks
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState(loadChoice); // { type: {id, name}, therapist: {id, name} }, kept on this device
  const [week, setWeek] = useState(null);           // null = the first week that fits
  const [day, setDay] = useState(null);
  const [picking, setPicking] = useState(null);     // the slot that is being reserved right now
  const [pick, setPick] = useState(null);           // { slot, until }

  const load = useCallback(async () => {
    try {
      setSlots(await freeSlots(new Date(), israelToDate(addDays(weekStartKey(), 7 * WEEKS), "00:00")));
      setFailed(false);
    } catch (e) { if (!endedSession(e)) setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load, version]);

  // a treatment that is being moved keeps its type; the saved type is for new ones
  const type = moving ? (moving.treatment_type_id ? { id: moving.treatment_type_id, name: moving.treatment_name } : null) : choice.type;
  const therapist = choice.therapist;
  const choose = (change) => { const c = { ...choice, ...change }; setChoice(c); if (!moving) saveChoice(c); };   // the week and the day stay, to compare what is open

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

  // where to start: this week, or the next one that has no treatment yet. When the week is ending with nothing left in it, the next.
  const firstWeek = useMemo(() => {
    const free = Array.from({ length: WEEKS }, (_, i) => addDays(thisWeek, 7 * i)).filter((w) => !bookedWeeks.includes(w));
    const ending = new Date(at(localKey(new Date()))).getUTCDay() >= 5;
    if (ending && free[0] === thisWeek && free[1] && view && !view.open.some((s) => weekStartKey(s.starts_at) === thisWeek)) return free[1];
    return free[0] ?? lastWeek;
  }, [thisWeek, lastWeek, bookedWeeks, view]);
  const w = week ?? firstWeek;
  const goWeek = (to, toDay = null) => { setWeek(to); setDay(toDay); };

  const days = Array.from({ length: 7 }, (_, i) => addDays(w, i));
  const inWeek = (view?.fit ?? []).filter((s) => weekStartKey(s.starts_at) === w);
  const byDay = (k) => inWeek.filter((s) => localKey(s.starts_at) === k);
  const shown = day && byDay(day).length ? day : days.find((k) => byDay(k).length);
  const booked = bookedWeeks.includes(w);
  const range = `${dayMonth(at(w))} ${L("עד", "to")} ${dayMonth(at(days[6]))}`;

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
          <WeekArrow label={L("לשבוע הקודם", "Previous week")} disabled={w <= thisWeek} onClick={() => goWeek(addDays(w, -7))} />
          <h2 className="tn" aria-live="polite">{range}</h2>
          <WeekArrow next label={L("לשבוע הבא", "Next week")} disabled={w >= lastWeek} onClick={() => goWeek(addDays(w, 7))} />
        </div>

        {booked ? <Note action={L("לשבוע הפנוי הבא", "Next free week")} onAction={nextFree(w, bookedWeeks, lastWeek) && (() => goWeek(nextFree(w, bookedWeeks, lastWeek)))}>
            {L("כבר נקבע לך טיפול לשבוע הזה. אפשר לקבוע טיפול אחד בכל שבוע.", "You already have a treatment this week. You can book one each week.")}</Note>
          : !inWeek.length ? <NoTimes view={view} week={w} thisWeek={thisWeek} moving={moving} onJump={(s) => goWeek(weekStartKey(s.starts_at), localKey(s.starts_at))}
              onClear={() => choose(moving ? { therapist: null } : { type: null, therapist: null })} />
          : <>
            <div className="days" role="group" aria-label={L("בחירת יום", "Choose a day")}>
              {days.map((k) => {
                const n = byDay(k).length;
                return <button key={k} type="button" className="day tn" disabled={!n} aria-pressed={n ? k === shown : undefined} onClick={() => setDay(k)}>
                  <span>{dayLetter(at(k))}</span><b>{dayNumber(at(k))}<small aria-hidden="true">{hebDay(at(k))}</small></b><span className="sr-only">, {dayFull(at(k))}, {hebDate(at(k))}{n ? "" : L(", אין שעות פנויות", ", no free times")}</span></button>;
              })}
            </div>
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
const nextFree = (w, taken, last) => { for (let k = addDays(w, 7); k <= last; k = addDays(k, 7)) if (!taken.includes(k)) return k; return null; };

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

// why this week is empty, and the shortest way on
function NoTimes({ view, week, thisWeek, moving, onJump, onClear }) {
  const clear = <button type="button" className="btn btn-line" onClick={onClear}>{moving ? L("הצגת כל המטפלים", "Show all therapists") : L("הצגת כל השעות", "Show all times")}</button>;
  if (!view.open.length) return <Note>{L("כרגע אין שעות פנויות. אפשר לכתוב לנו ב", "There are no free times right now. You can message us on ")}<WaLink>{L("וואטסאפ", "WhatsApp")}</WaLink>.</Note>;
  const here = week === thisWeek ? L("השבוע", "this week") : L("בשבוע הזה", "in this week");
  const filtered = view.open.some((s) => weekStartKey(s.starts_at) === week);
  const near = view.fit.find((s) => weekStartKey(s.starts_at) > week) ?? view.fit[0];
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
