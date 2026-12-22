import React, { useEffect, useRef, useState } from "react";
import { L, setPrefs, usePrefs } from "./prefs.js";

export default function A11yMenu() {
  const p = usePrefs();
  const [open, setOpen] = useState(false);
  const box = useRef(null), btn = useRef(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const options = [
    ["invert", L("היפוך צבעים", "Invert colors")],
    ["bigText", L("טקסט גדול", "Larger text")],
    ["still", L("עצירת אנימציות", "Stop animations")],
  ];
  const changed = options.some(([k]) => p[k]);

  return (
    <aside className="a11y" ref={box} aria-label={L("נגישות", "Accessibility")}
      onKeyDown={(e) => { if (open && e.key === "Escape") { setOpen(false); btn.current?.focus(); } }}>
      <button type="button" ref={btn} className="a11y-btn" aria-expanded={open} aria-controls="a11y-panel"
        aria-label={L("תפריט נגישות", "Accessibility menu")} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="4.2" r="1.7" fill="currentColor" stroke="none" />
          <path d="M4.5 8.6 12 10l7.5-1.4M12 10v4.5M12 14.5 8.6 21M12 14.5 15.4 21" />
        </svg>
      </button>
      <div className="a11y-panel" id="a11y-panel" hidden={!open}>
        <h2>{L("נגישות", "Accessibility")}</h2>
        {options.map(([k, label]) => (
          <button key={k} type="button" role="switch" aria-checked={p[k]} className="a11y-opt" onClick={() => setPrefs({ [k]: !p[k] })}>
            <span>{label}</span><span className="a11y-switch" aria-hidden="true" />
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" disabled={!changed}
          onClick={() => setPrefs({ invert: false, bigText: false, still: false })}>{L("איפוס", "Reset")}</button>
      </div>
    </aside>
  );
}
