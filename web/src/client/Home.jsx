import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, weekStartKey } from "../lib.js";
import { L } from "../prefs.js";
import { useApp, Spinner, useTitle } from "../ctx.jsx";
import { endedSession, leave, greeting, rpc } from "./api.js";
import { Header, LoadError } from "./ui.jsx";
import Booking from "./Booking.jsx";
import { Next, Later, Past, CancelSheet, AbsenceSheet, DetailsSheet } from "./Treatments.jsx";
import { Pending, PaymentCheck } from "./Payment.jsx";

// asks the server every 20 seconds whether this sign-in is still the active one, and tells it whether the person did anything
function useSessionWatch() {
  useEffect(() => {
    let active = true;
    const touch = () => { active = true; };
    const kinds = ["pointerdown", "keydown", "scroll"];
    kinds.forEach((k) => window.addEventListener(k, touch, { passive: true }));
    const check = async () => {
      const was = active; active = false;
      const { data, error } = await supabase.rpc("session_state", { p_active: was });
      if (error) { active = active || was; return; }
      if (data !== "ok") leave(data === "none" ? undefined : data);
    };
    const t = setInterval(check, 20_000);
    const seen = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", seen); kinds.forEach((k) => window.removeEventListener(k, touch)); };
  }, []);
}

export default function Home() {
  const { session, notify } = useApp();
  useTitle(L("הטיפולים שלי", "My treatments"));
  useSessionWatch();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);

  const [data, setData] = useState(null);         // { profile, bookings }
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);      // changes when the free times should be read again
  const [sheet, setSheet] = useState(null);       // { is: "cancel" | "absence" | "details", b }
  const [moving, setMoving] = useState(null);     // the treatment that is getting a new time
  const [paid, setPaid] = useState(() => (window.location.hash.match(/^#\/paid\/([0-9a-f-]{36})$/i) || [])[1] ?? null);
  const loaded = useRef(false);

  const load = useCallback(async () => {
    try {
      const [p, bookings] = await Promise.all([
        supabase.from("profiles").select("first_name,last_name,phone,email").eq("id", session.user.id).single(),
        rpc("my_bookings"),
      ]);
      if (p.error) throw p.error;
      loaded.current = true;
      setFailed(false); setData({ profile: p.data, bookings });
    } catch (e) {
      if (endedSession(e)) return;
      if (loaded.current) notify(L("הרשימה לא התעדכנה. כדאי לבדוק את החיבור לאינטרנט.", "The list was not updated. Check your internet connection.")); else setFailed(true);
    }
  }, [session.user.id, notify]);
  const refresh = useCallback(() => { load(); setVersion((v) => v + 1); }, [load]);
  useEffect(() => { load(); }, [load]);
  // coming back to the tab: what was free may not be free any more
  useEffect(() => {
    let left = 0;
    const on = () => { if (document.visibilityState === "hidden") left = Date.now(); else if (left && Date.now() - left > 60_000) refresh(); };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [refresh]);

  const bookings = data?.bookings, profile = data?.profile;
  const { pending, coming, past } = useMemo(() => {
    const paidOnes = (bookings ?? []).filter((b) => b.status === "confirmed");
    return {
      pending: (bookings ?? []).find((b) => b.status === "pending_payment"),
      coming: paidOnes.filter((b) => new Date(b.ends_at) > now).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at)),
      past: paidOnes.filter((b) => new Date(b.ends_at) <= now),
    };
  }, [bookings, now]);
  const next = coming[0];
  const bookedWeeks = useMemo(() => (bookings ?? []).filter((b) => b.booking_id !== moving?.booking_id).map((b) => weekStartKey(b.starts_at)), [bookings, moving]);

  const closePaid = () => { setPaid(null); history.replaceState(null, "", window.location.pathname); refresh(); };
  const startMove = (b) => { setSheet(null); setMoving(b); window.scrollTo(0, 0); };
  const act = { onMove: startMove, onCancel: (b) => setSheet({ is: "cancel", b }), onAbsence: (b) => setSheet({ is: "absence", b }), onOpen: (b) => setSheet({ is: "details", b }) };
  const closeSheet = () => setSheet(null);

  let body;
  if (failed) body = <LoadError onRetry={() => { setFailed(false); load(); }}>{L("הטיפולים שלך לא נטענו.", "Your treatments could not be loaded.")}</LoadError>;
  else if (!data) body = <div className="center"><Spinner /></div>;
  else if (moving) body = (
    <div className="home moving">
      <Booking key="move" moving={moving} bookedWeeks={bookedWeeks} version={version} profile={profile} onChanged={load}
        onStop={() => setMoving(null)} onMoved={() => { setMoving(null); refresh(); }} />
    </div>);
  else if (pending) body = <div className="home one"><Pending b={pending} profile={profile} onCancel={act.onCancel} onPaid={() => setPaid(pending.booking_id)} onGone={refresh} /></div>;
  else body = (
    <div className={`home ${next ? "has-next" : "is-free"}`}>
      <div className="home-side">
        {next
          ? <><Next b={next} now={now} profile={profile} act={act} /><Later list={coming.slice(1)} onOpen={act.onOpen} /></>
          : <div className="hello"><h1>{greeting()}, <bdi>{profile.first_name}</bdi></h1><p>{L("מתי נוח לך להגיע?", "When would you like to come?")}</p></div>}
      </div>
      <Booking key={next ? "next" : "first"} bookedWeeks={bookedWeeks} hasNext={Boolean(next)} version={version} profile={profile} onChanged={load} />
      <Past list={past} />
    </div>);

  return (
    <div className="shell">
      <Header signedIn onHome={(e) => { e.preventDefault(); setMoving(null); setSheet(null); window.scrollTo(0, 0); refresh(); }} />
      <main id="main" tabIndex={-1}>{body}</main>
      <footer className="foot"><a href="#/privacy">{L("מדיניות הפרטיות", "Privacy policy")}</a></footer>

      {sheet?.is === "details" && <DetailsSheet b={sheet.b} now={now} profile={profile} act={act} onClose={closeSheet} />}
      {sheet?.is === "cancel" && <CancelSheet b={sheet.b} onClose={closeSheet} onDone={refresh} />}
      {sheet?.is === "absence" && <AbsenceSheet b={sheet.b} onClose={closeSheet} onDone={load} />}
      {paid && data && <PaymentCheck id={paid} profile={profile} onClose={closePaid} />}
    </div>
  );
}
