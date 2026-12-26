import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { L, motionOff, setPrefs, usePrefs } from "../prefs.js";
import { LOGO_SRC, LangSwitch, Modal, Db } from "../ctx.jsx";
import { fmtTime, ORG_PHONE, ORG_WA } from "../lib.js";
import { nm, leave, dayFull } from "./api.js";


export const Name = ({ children }) => <Db>{nm(children)}</Db>;

// "טיפול רגשי אצל נועה ברק" / "Emotional therapy with Noa Barak"
export const What = ({ b, type = b.treatment_name }) => <>
  {type && <><Name>{type}</Name> </>}{L("אצל", type ? "with" : "With")} <Name>{b.therapist_name}</Name>
</>;
export const When = ({ b }) => <><span>{dayFull(b.starts_at)}</span>, <span className="tn">{fmtTime(b.starts_at)}</span></>;

// The rings that spread from the thing that was chosen. k: a new value sends them out again.
const R = [[44, .55], [84, .42], [134, .32], [196, .24], [270, .17], [356, .11]];
export const Rings = ({ k, flat = .42, from = 0, className = "" }) => (
  <svg key={k} className={`rings ${className}`} viewBox="-360 -360 720 720" width="720" height="720" aria-hidden="true">
    {R.slice(from).map(([r, o], i) => <ellipse key={r} rx={r} ry={r * flat} strokeWidth={2.2 - i * .25} style={{ "--o": o, animationDelay: `${i * 60}ms` }} />)}
  </svg>
);

// close around a drop, so that no ring runs through the text near it
export const DropRings = ({ k }) => (
  <svg key={k} className="rings round" viewBox="-360 -360 720 720" width="720" height="720" aria-hidden="true">
    {[[108, .5], [120, .32], [133, .18]].map(([r, o], i) => <ellipse key={r} rx={r} ry={r} strokeWidth={2} style={{ "--o": o, animationDelay: `${i * 60}ms` }} />)}
  </svg>
);

// beside the title of the booking screen, away from the days and times
export const HeadRings = () => <span className="head-rings" aria-hidden="true"><Rings k="head" /></span>;

export function Header({ signedIn, onHome }) {
  return (
    <header className="top">
      <a className="logo" href="#/" onClick={onHome}><img src={LOGO_SRC} width="80" height="42" alt={L("אדוות - ארגון משפחות הפצועים, למסך הראשי", "Advot, home")} /></a>
      <div className="top-acts">
        <LangSwitch />
        {signedIn && <button type="button" className="btn btn-quiet" onClick={() => leave()}>{L("יציאה", "Sign out")}</button>}
      </div>
    </header>
  );
}

// the two screens, in a floating bar between the accessibility and WhatsApp buttons
const navIcon = (d) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export function Nav({ at }) {
  const bar = useRef(null), mark = useRef(null);
  // the light mark is one element that slides to the current screen
  useLayoutEffect(() => {
    const place = () => {
      const a = bar.current?.querySelector("[aria-current]");
      if (a) { mark.current.style.left = `${a.offsetLeft}px`; mark.current.style.width = `${a.offsetWidth}px`; }
    };
    place();
    const seen = new ResizeObserver(place); seen.observe(bar.current);
    return () => seen.disconnect();
  });
  const items = [
    ["home", "#/", L("התורים שלי", "My bookings"), navIcon(<path d="M4 10.500 12 4l8 6.500V18a2 2 0 0 1-2 2h-3.500v-5h-5v5H6a2 2 0 0 1-2-2Z" />)],
    ["book", "#/book", L("קביעת טיפול", "Book"), navIcon(<><rect x="3.500" y="5" width="17" height="15.500" rx="3.500" /><path d="M3.500 10h17M8 3v4M16 3v4M12 12.700v5M9.500 15.200h5" /></>)],
  ];
  return (
    <nav className="nav" ref={bar} aria-label={L("ניווט ראשי", "Main")}>
      <span className="nav-mark" ref={mark} aria-hidden="true" />
      {items.map(([id, href, label, icon]) => (
        <a key={id} href={href} aria-current={id === at ? "page" : undefined} onClick={() => window.scrollTo(0, 0)}>{icon}<span>{label}</span></a>
      ))}
    </nav>
  );
}

export const calendarIcon = navIcon(<><rect x="3.500" y="5" width="17" height="15.500" rx="3.500" /><path d="M3.500 10h17M8 3v4M16 3v4M12 12.700v5M9.500 15.200h5" /></>);
export const waIcon = <svg viewBox="0 0 24 24" width="27" height="27" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
  <path d="M3.6 20.4l1.2-4.300A8.600 8.600 0 1 1 8 19.300Z" />
  <path d="M8.900 8.100c.4-.5 1-.4 1.200.1l.5 1.200c.1.300 0 .6-.2.800l-.4.400c.6 1.300 1.600 2.300 2.900 2.900l.4-.4c.2-.2.500-.3.800-.2l1.200.5c.5.2.6.8.1 1.200-.7.700-1.700.900-2.700.500a7.800 7.800 0 0 1-4.300-4.300c-.4-1-.2-2 .5-2.700Z" fill="currentColor" stroke="none" />
</svg>;

// accessibility on one side, WhatsApp on the other, on every screen
export function Floating() {
  const p = usePrefs();
  const [open, setOpen] = useState(false);
  const box = useRef(null), btn = useRef(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const options = [["dark", L("מצב כהה", "Dark mode")], ["bigText", L("טקסט גדול", "Larger text")], ["still", L("עצירת אנימציות", "Stop animations")]];
  return <>
    <div className="strip" aria-hidden="true" />
    <aside aria-label={L("נגישות ויצירת קשר", "Accessibility and contact")}>
    <div className="a11y" ref={box}
      onKeyDown={(e) => { if (open && e.key === "Escape") { setOpen(false); btn.current?.focus(); } }}>
      <button type="button" ref={btn} className="fab" aria-expanded={open} aria-controls="a11y-panel" aria-label={L("תפריט נגישות", "Accessibility menu")} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="4.200" r="1.700" fill="currentColor" stroke="none" /><path d="M4.500 8.600 12 10l7.500-1.400M12 10v4.500M12 14.500 8.600 21M12 14.500 15.400 21" />
        </svg>
      </button>
      <div className="a11y-panel" id="a11y-panel" hidden={!open}>
        <h2>{L("נגישות", "Accessibility")}</h2>
        {options.map(([k, label]) => (
          <button key={k} type="button" role="switch" aria-checked={Boolean(p[k])} className="a11y-opt" onClick={() => setPrefs({ [k]: !p[k] })}>
            <span>{label}</span><span className="switch" aria-hidden="true" />
          </button>
        ))}
        <button type="button" className="btn btn-line btn-block" disabled={!options.some(([k]) => p[k])}
          onClick={() => setPrefs({ dark: false, bigText: false, still: false })}>{L("איפוס", "Reset")}</button>
      </div>
    </div>
    <a className="fab fab-wa" href={ORG_WA} target="_blank" rel="noopener noreferrer" aria-label={L("וואטסאפ לאדוות", "WhatsApp Advot")}>{waIcon}</a>
    </aside>
  </>;
}

export const WaLink = ({ children }) => <a href={ORG_WA} target="_blank" rel="noopener noreferrer">{children ?? <>{L("וואטסאפ", "WhatsApp")} <span dir="ltr" className="tn">{ORG_PHONE}</span></>}</a>;

// A sheet that rises from the bottom on a phone and sits in the middle on a wide screen.
// Anything inside can close it, with its way out, through useClose().
const CloseCtx = createContext(null);
export const useClose = () => useContext(CloseCtx);   // null = not inside a sheet
// the handle at the top of a drawer (phones only): pulling it down closes the drawer
function Grip({ onPull }) {
  const from = useRef(null);
  const box = (e) => e.currentTarget.closest(".modal");
  const end = (e) => {
    if (from.current === null) return;
    const far = e.clientY - from.current > 80; from.current = null;
    box(e).style.transform = "";
    if (far && e.type === "pointerup") onPull();
  };
  return <div className="grip" aria-hidden="true" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
    onPointerMove={(e) => { if (from.current !== null) box(e).style.transform = `translateY(${Math.max(0, e.clientY - from.current)}px)`; }}
    onPointerUp={end} onPointerCancel={end} />;
}

// One layer only: a sheet never opens another sheet. What needs more room opens inside it (see Actions).
// On a phone it is a drawer from the bottom, on a computer a dialog in the middle.
export function Sheet({ onClose, locked, wave, children }) {
  const [out, setOut] = useState(false);
  const last = useRef(onClose); last.current = onClose;
  const close = () => { if (locked || out) return; setOut(true); setTimeout(() => last.current?.(), motionOff() ? 0 : 180); };
  return (
    <CloseCtx.Provider value={close}>
      <Modal onClose={close} className={`${wave ? "wave" : ""}${out ? " out" : ""}`}>{!wave && <Grip onPull={close} />}{children}</Modal>
    </CloseCtx.Provider>
  );
}
export const CloseButton = ({ children, className = "btn btn-quiet btn-block", ...p }) => {
  const close = useClose();
  return <button type="button" className={className} onClick={close} {...p}>{children}</button>;
};

// a load that failed never looks like "nothing here"
export const LoadError = ({ onRetry, children }) => (
  <div className="note" role="alert"><p>{children}</p><button type="button" className="btn btn-line" onClick={onRetry}>{L("ניסיון נוסף", "Try again")}</button></div>
);

export function useCountdown(until) {
  const calc = () => Math.max(0, new Date(until) - Date.now());
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    const t = setInterval(() => setLeft(calc()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return left;
}
export const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
export const HeldFor = ({ left }) => <>
  <p className="held tn" role="timer">{L("השעה שמורה לך עוד", "Held for you for")} <bdi>{mmss(left)}</bdi></p>
  <span className="sr-only" role="status">{left > 0 && left <= 120_000 ? L("נותרו פחות משתי דקות", "Less than two minutes left") : ""}</span>
</>;

// the chosen time, with the remaining minutes as a ring around it (part: 0 to 1)
export const Dial = ({ b, part }) => (
  <div className="dial tn">
    <svg className="dial-ring" viewBox="0 0 172 172" aria-hidden="true">
      <circle cx="86" cy="86" r="80" className="dial-track" />
      <circle cx="86" cy="86" r="80" className="dial-left" pathLength="1" strokeDasharray={`${Math.max(.0001, part)} 2`} />
    </svg>
    <div><b>{fmtTime(b.starts_at)}</b><span>{L("עד", "to")} {fmtTime(b.ends_at)}</span></div>
  </div>
);
