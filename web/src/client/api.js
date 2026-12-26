// What only the client site needs: its messages, signing in and out, dates, sharing a treatment.
import { supabase, signOut, TZ, fmtFull, fmtTime } from "../lib.js";
import { L, isEn } from "../prefs.js";
import { EN } from "./names.js";

const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const nm = (he) => (isEn() && EN[he?.trim()]) || he || "";

const MESSAGES = {
  NEED_FIRST: ["חסר שם פרטי.", "Enter your first name."],
  NEED_LAST: ["חסר שם משפחה.", "Enter your last name."],
  NEED_EMAIL: ["חסרה כתובת מייל.", "Enter your email address."],
  NEED_PHONE: ["חסר מספר טלפון.", "Enter your phone number."],
  NEED_PASSWORD: ["חסרה סיסמה.", "Enter your password."],
  BAD_PASSWORD: ["הסיסמה צריכה להיות באורך 8 תווים לפחות.", "Use at least 8 characters."],
  NEED_CONFIRM: ["צריך להקליד את הסיסמה פעם נוספת.", "Enter the password again."],
  PASSWORD_MISMATCH: ["הסיסמאות אינן זהות.", "The passwords do not match."],
  WEAK_PASSWORD: ["הסיסמה הזו קלה מדי לניחוש. כדאי לבחור סיסמה אחרת.", "This password is too easy to guess. Choose another one."],
  BAD_EMAIL: ["כתובת המייל אינה תקינה. לדוגמה: name@example.com", "This email address is not valid. Example: name@example.com"],
  INVALID_EMAIL: ["הכתובת הזו אינה תקינה או שאינה יכולה לקבל מיילים.", "This email address is not valid or cannot receive mail."],
  INVALID_PHONE: ["צריך מספר טלפון ישראלי, למשל 050-1234567.", "Enter an Israeli phone number, for example 050-1234567."],
  NEED_CODE: ["הקוד הוא 6 ספרות, והוא מופיע במייל ששלחנו.", "Enter the 6 digits from the email."],
  WRONG_CODE: ["הקוד אינו נכון. הקוד הנכון מופיע במייל האחרון ששלחנו.", "This code is not correct. Use the one in the latest email we sent."],
  CODE_EXPIRED: ["הקוד כבר לא בתוקף. אפשר לבקש קוד חדש.", "This code is no longer valid. Ask for a new one."],
  CODE_NOT_SENT: ["המייל לא נשלח. כדאי לבדוק את הכתובת ולנסות שוב.", "The email was not sent. Check the address and try again."],
  INVALID_CREDENTIALS: ["המייל או הסיסמה אינם נכונים.", "The email or password is not correct."],
  TOO_MANY_ATTEMPTS: ["היו יותר מדי ניסיונות. אפשר לנסות שוב בעוד כמה דקות.", "Too many attempts. Try again in a few minutes."],
  INVALID_INPUT: ["חלק מהפרטים חסרים או אינם תקינים.", "Some details are missing or not valid."],
  PHONE_EXISTS: ["מספר הטלפון הזה כבר רשום בחשבון אחר.", "This phone number already belongs to another account."],
  EMAIL_EXISTS: ["כבר יש חשבון עם כתובת המייל הזו.", "There is already an account with this email address."],
  SLOT_TAKEN: ["השעה הזו נתפסה הרגע. אפשר לבחור שעה אחרת.", "This time was just taken. You can choose another one."],
  SLOT_HELD: ["השעה הזו שמורה כרגע לאדם אחר. אפשר לבחור שעה אחרת.", "Someone else is holding this time. You can choose another one."],
  SLOT_UNAVAILABLE: ["השעה הזו כבר לא פנויה.", "This time is no longer available."],
  HOLD_EXPIRED: ["הזמן השמור הסתיים. אפשר לבחור שעה שוב.", "The time is no longer held. You can choose again."],
  WEEK_LIMIT: ["כבר נקבע לך טיפול בשבוע הזה.", "You already have a treatment in that week."],
  PENDING_EXISTS: ["יש לך טיפול שמחכה לתשלום.", "You have a treatment waiting for payment."],
  CANNOT_CANCEL: ["אפשר לבטל עד 24 שעות לפני הטיפול.", "You can cancel up to 24 hours before the treatment."],
  CANNOT_MOVE: ["אפשר לשנות מועד עד 24 שעות לפני הטיפול.", "You can change the time up to 24 hours before the treatment."],
  MOVE_LIMIT: ["המועד של הטיפול הזה כבר השתנה הרבה פעמים. לשינוי נוסף אפשר לפנות אלינו בוואטסאפ.", "This treatment has been moved many times. To move it again, message us on WhatsApp."],
  CANNOT_REPORT: ["השעה כבר לא שמורה, ולכן אי אפשר לדווח מכאן. אפשר לכתוב לנו בוואטסאפ ולצרף את אישור התשלום.", "This time is no longer held, so it cannot be reported here. Message us on WhatsApp with your payment confirmation."],
  BAD_FILE: ["הקובץ לא נפתח או גדול מדי. אפשר לבחור תמונה או קובץ PDF עד 5MB.", "The file could not be opened or is too large. Choose a picture or a PDF up to 5MB."],
  CANNOT_NOTIFY: ["אפשר לעדכן ב-24 השעות שלפני הטיפול.", "You can tell us in the 24 hours before the treatment."],
  INVALID_TREATMENT: ["סוג הטיפול הזה לא ניתן אצל המטפל או המטפלת שנבחרו.", "This therapist does not offer this treatment."],
};
export function errText(e) {
  const code = String(typeof e === "string" ? e : e?.error ?? e?.message ?? "");
  const k = Object.keys(MESSAGES).find((m) => code.includes(m));
  return k ? L(...MESSAGES[k]) : L("הפעולה לא הצליחה. כדאי לבדוק את החיבור לאינטרנט ולנסות שוב.", "That did not work. Check your internet connection and try again.");
}

// ---------- signing in and out ----------
export async function callAuth(payload) {
  const res = await fetch(`${url}/functions/v1/client-auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw body;
  if (!body.access_token) return body;   // a code was emailed, nobody is signed in yet
  const { error } = await supabase.auth.setSession(body);
  if (error) throw error;
}

const CHOICE = "advot-choice", OUT = "advot-out";
export const loadChoice = () => { try { return JSON.parse(localStorage.getItem(CHOICE)) ?? {}; } catch { return {}; } };
export const saveChoice = (c) => { try { localStorage.setItem(CHOICE, JSON.stringify(c)); } catch {} };
// why: "idle" | "replaced" → explained on the sign-in screen
export function leave(why) {
  try { localStorage.removeItem(CHOICE); if (why) sessionStorage.setItem(OUT, why); } catch {}
  signOut();
}
export const leftBecause = () => { try { return sessionStorage.getItem(OUT); } catch { return null; } };
export const clearLeft = () => { try { sessionStorage.removeItem(OUT); } catch {} };
// an action refused because this sign-in is no longer the active one → true, and we are on the way out
export function endedSession(e) {
  const m = String(e?.message ?? e?.error ?? "");
  const why = m.includes("SESSION_IDLE") ? "idle" : m.includes("SESSION_REPLACED") ? "replaced" : "";
  if (why) leave(why);
  return Boolean(why);
}

// ---------- reading ----------
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}
// free times only, a page at a time (the server returns up to 1000 rows per request)
export async function freeSlots(from, to) {
  const all = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await supabase.rpc("get_week_slots", { p_from: from.toISOString(), p_to: to.toISOString() })
      .eq("is_taken", false).range(at, at + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

// ---------- dates ----------
const f = (opts, d) => new Intl.DateTimeFormat(isEn() ? "en-GB" : "he-IL", { timeZone: TZ, ...opts }).format(new Date(d));
export const at = (dayKey) => `${dayKey}T12:00:00Z`;
export const dayLetter = (d) => f({ weekday: isEn() ? "short" : "narrow" }, d);                 // ב׳ | Mon
export const dayNumber = (d) => f({ day: "numeric" }, d);
export const dayMonth = (d) => (isEn() ? f({ day: "numeric", month: "short" }, d) : f({ day: "numeric", month: "numeric" }, d));   // 28.12 | 28 Dec
export const monthYear = (d) => f({ month: "long", year: "numeric" }, d);                           // ינואר 2027
export const dayFull = (d) => f({ weekday: "long", day: "numeric", month: "long" }, d);         // יום שני, 28 בדצמבר
export const dayShort = (d) => `${f({ weekday: "long" }, d)}, ${dayMonth(d)}`;                    // יום שני, 28.12

// The Hebrew date, by the civil day (after sunset the next Hebrew day has already begun): כ״א בטבת | 21 Tevet
const LETTERS = [[400, "ת"], [300, "ש"], [200, "ר"], [100, "ק"], [90, "צ"], [80, "פ"], [70, "ע"], [60, "ס"], [50, "נ"], [40, "מ"], [30, "ל"], [20, "כ"], [10, "י"],
  [9, "ט"], [8, "ח"], [7, "ז"], [6, "ו"], [5, "ה"], [4, "ד"], [3, "ג"], [2, "ב"], [1, "א"]];
function letters(n) {
  let s = "";
  for (const [v, c] of LETTERS) while (n >= v) { if (n === 15 || n === 16) { s += n === 15 ? "טו" : "טז"; n = 0; break; } s += c; n -= v; }
  return s.length > 1 ? `${s.slice(0, -1)}״${s.slice(-1)}` : `${s}׳`;
}
const hebParts = (d) => Object.fromEntries(new Intl.DateTimeFormat(`${isEn() ? "en" : "he-IL"}-u-ca-hebrew-nu-latn`, { timeZone: TZ, day: "numeric", month: "long", year: "numeric" })
  .formatToParts(new Date(d)).map((x) => [x.type, x.value]));
export const hebDay = (d) => { const p = hebParts(d); return isEn() ? p.day : letters(+p.day); };
export const hebDate = (d, year) => { const p = hebParts(d); return isEn() ? `${p.day} ${p.month}${year ? ` ${p.year}` : ""}` : `${letters(+p.day)} ב${p.month}${year ? ` ${letters(+p.year % 1000)}` : ""}`; };
export const greeting = () => {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).format(new Date()));
  if (h >= 5 && h < 12) return L("בוקר טוב", "Good morning");
  if (h >= 12 && h < 17) return L("צהריים טובים", "Good afternoon");
  return L("ערב טוב", "Good evening");
};

// ---------- sharing one treatment ----------
const site = () => window.location.origin + window.location.pathname;
const withWhom = (b) => L(`אצל ${b.therapist_name}`, `with ${nm(b.therapist_name)}`);
const rule = () => `${L("שינוי מועד או ביטול, עד 24 שעות לפני", "To move or cancel, up to 24 hours before")}: ${site()}`;
export const shareText = (b) => [
  L("הטיפול שלי באדוות", "My treatment at Advot"),
  fmtFull(b.starts_at),
  `${fmtTime(b.starts_at)}–${fmtTime(b.ends_at)}`,
  [nm(b.treatment_name), withWhom(b)].filter(Boolean).join(" "),
  "", rule(),
].join("\n");

const stamp = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const title = (b) => `${L("טיפול באדוות", "Treatment at Advot")}${b.treatment_name ? `: ${nm(b.treatment_name)}` : ""}`;
const details = (b) => `${withWhom(b)}\n${rule()}`;
export const googleUrl = (b) => `https://calendar.google.com/calendar/render?${new URLSearchParams({
  action: "TEMPLATE", text: title(b), dates: `${stamp(b.starts_at)}/${stamp(b.ends_at)}`, details: details(b), ctz: TZ })}`;
export function downloadIcs(b) {
  const esc = (t) => t.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Advot//Booking//HE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", `UID:${b.booking_id}@advot`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(b.starts_at)}`, `DTEND:${stamp(b.ends_at)}`,
    `SUMMARY:${esc(title(b))}`, `DESCRIPTION:${esc(details(b))}`,
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", `DESCRIPTION:${esc(title(b))}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  a.download = "advot-treatment.ics";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
