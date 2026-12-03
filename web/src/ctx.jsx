import React, { createContext, useContext } from "react";
import { supabase } from "./lib.js";

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);
export const go = (path) => { window.location.hash = path; };

export function Logo() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <path d="M12 21c-4.5-2.6-8-6-8-10a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 11c0 4-3.5 7.4-8 10z" />
      </svg>
    </span>
  );
}

export function TopBar({ title = "זימון תורים", children }) {
  return (
    <header className="topbar">
      <a className="brand" href="#/"><Logo />{title}</a>
      <div className="topbar-actions">
        {children}
        <button className="btn btn-quiet btn-sm" onClick={() => supabase.auth.signOut()}>התנתקות</button>
      </div>
    </header>
  );
}

export function Modal({ children, onClose }) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}
