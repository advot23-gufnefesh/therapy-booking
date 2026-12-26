import { useSyncExternalStore } from "react";

// Visitor preferences kept in this browser: language, and the accessibility menu's choices.
const ADMIN = import.meta.env.VITE_APP === "admin";   // the admin site is Hebrew only
const KEY = "advot-prefs";
const DEFAULTS = { lang: "he", invert: false, dark: false, bigText: false, still: false };
const deviceDark = window.matchMedia("(prefers-color-scheme: dark)");
const deviceStill = window.matchMedia("(prefers-reduced-motion: reduce)");

let prefs = DEFAULTS;
try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch {}
if (ADMIN || prefs.lang !== "en") prefs = { ...prefs, lang: "he" };

const listeners = new Set();
function apply() {
  const el = document.documentElement;
  el.lang = prefs.lang;
  el.dir = prefs.lang === "en" ? "ltr" : "rtl";
  // the client site is light unless dark mode was chosen; on the admin site:
  // inverted = the opposite of what the device shows: light turns dark, dark turns light
  if (!ADMIN) el.dataset.theme = prefs.dark ? "dark" : "light";
  else if (prefs.invert) el.dataset.theme = deviceDark.matches ? "light" : "dark"; else delete el.dataset.theme;
  if (prefs.bigText) el.dataset.text = "big"; else delete el.dataset.text;
  if (prefs.still) el.dataset.motion = "off"; else delete el.dataset.motion;
}
apply();
deviceDark.addEventListener("change", apply);

export function setPrefs(change) {
  prefs = { ...prefs, ...change };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {}
  apply();
  listeners.forEach((l) => l());
}
export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => prefs);

export const isEn = () => prefs.lang === "en";
export const motionOff = () => prefs.still || deviceStill.matches;
// one text in both languages; App re-renders when the language changes
export const L = (he, en) => (isEn() ? en : he);
