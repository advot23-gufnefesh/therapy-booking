import React, { createContext, useContext, useEffect, useRef } from "react";
import { signOut, APP } from "./lib.js";
import { L, isEn, setPrefs } from "./prefs.js";

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);
export const go = (path) => { window.location.hash = path; };

const BASE = import.meta.env.BASE_URL;
export const LOGO_SRC = `${BASE}logo-wide.png`;

export function Logo({ height }) {
  return (
    <span className="logo-chip">
      <img src={LOGO_SRC} alt={L("אדוות - ארגון משפחות הפצועים", "Advot")} style={height ? { height } : undefined} />
    </span>
  );
}

export const Spinner = () => <span className="spinner-wrap" role="status"><span className="spinner" aria-hidden="true" style={{ display: "inline-block", verticalAlign: "middle" }} /><span className="sr-only">{L("טוען…", "Loading…")}</span></span>;

// page title for the browser tab and screen readers
export function useTitle(title) {
  useEffect(() => { document.title = `${title} | ${L("אדוות", "Advot")}`; }, [title]);
}

// shows the language you would switch to, written in that language
export const LangSwitch = () => {
  const to = isEn() ? "he" : "en";
  return <button type="button" className="btn btn-quiet btn-sm" lang={to} onClick={() => setPrefs({ lang: to })}>{to === "en" ? "English" : "עברית"}</button>;
};

// names typed in Hebrew by the admin (therapists, treatment types): read and laid out as Hebrew inside English text
export const Db = ({ children }) => (isEn() && /[\u0590-\u05FF]/.test(children ?? "") ? <bdi lang="he">{children}</bdi> : <>{children}</>);

const focusMain = () => document.getElementById("main")?.focus();

// first Tab stop: jump over the header (a button, because the site uses the URL hash for navigation)
export const SkipLink = () => <button type="button" className="skip-link" onClick={focusMain}>{L("דילוג לתוכן המרכזי", "Skip to main content")}</button>;

// onHome: what "home" means on this site (the logo always leads there)
export function TopBar({ title = L("זימון תורים", "Appointments"), onHome, children }) {
  const home = (e) => { e.preventDefault(); onHome?.(); window.scrollTo({ top: 0 }); };
  return (
    <header className="topbar">
      <a className="brand" href="#/" onClick={home} aria-label={`${title} – ${L("אדוות, לדף הבית", "Advot, home page")}`}><Logo /><span className="sub">{title}</span></a>
      <div className="topbar-actions">
        {children}
        {APP === "client" && <LangSwitch />}
        <button className="btn btn-quiet btn-sm" onClick={() => signOut()}>{L("התנתקות", "Sign out")}</button>
      </div>
    </header>
  );
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

// Accessible dialog: named by its heading, takes focus, keeps Tab inside, closes with Escape,
// and gives focus back to where it was.
export function Modal({ children, onClose, className = "" }) {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {   // every render: the heading can change while the dialog is open
    const h = ref.current?.querySelector("h2");
    if (h) ref.current.setAttribute("aria-label", h.textContent);
  });

  useEffect(() => {
    const box = ref.current, opener = document.activeElement;
    box.focus();
    const onKey = (e) => {
      const all = document.querySelectorAll(".modal");
      if (all[all.length - 1] !== box) return;   // only the top dialog reacts
      if (e.key === "Escape") { e.preventDefault(); close.current?.(); return; }
      if (e.key !== "Tab") return;
      const items = [...box.querySelectorAll(FOCUSABLE)];
      const at = items.indexOf(document.activeElement);
      if (!items.length) { e.preventDefault(); box.focus(); }
      else if (e.shiftKey && at <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && (at === items.length - 1 || !box.contains(document.activeElement))) { e.preventDefault(); items[0].focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // the opener may be re-created by a refresh right after closing, so check a moment later
      setTimeout(() => {
        if (document.querySelector(".modal")) return;
        if (opener?.isConnected && !opener.disabled && opener !== document.body) opener.focus();
        else if (document.activeElement === document.body) focusMain();
      }, 50);
    };
  }, []);

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${className}`.trim()} role="dialog" aria-modal="true" tabIndex={-1} ref={ref}>{children}</div>
    </div>
  );
}
