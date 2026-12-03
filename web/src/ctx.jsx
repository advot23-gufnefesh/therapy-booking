import React, { createContext, useContext } from "react";
import { signOutTo } from "./lib.js";

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);
export const go = (path) => { window.location.hash = path; };

const BASE = import.meta.env.BASE_URL;
export const LOGO_SRC = `${BASE}logo-wide.png`;

export function Logo({ height }) {
  return (
    <span className="logo-chip">
      <img src={LOGO_SRC} alt="אדוות - ארגון משפחות הפצועים" style={height ? { height } : undefined} />
    </span>
  );
}

export function TopBar({ title = "זימון תורים", children }) {
  return (
    <header className="topbar">
      <a className="brand" href="#/"><Logo /><span className="sub">{title}</span></a>
      <div className="topbar-actions">
        {children}
        <button className="btn btn-quiet btn-sm" onClick={() => signOutTo(window.location.hash.startsWith("#/admin") ? "#/admin" : "#/")}>התנתקות</button>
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
