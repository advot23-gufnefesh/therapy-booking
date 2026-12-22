import { createClient } from "@supabase/supabase-js";
import { L, isEn } from "./prefs.js";

export const APP = import.meta.env.VITE_APP === "admin" ? "admin" : "client";
// separate browser storage per site, so the admin and client sign-ins never share or block each other
const STORAGE_KEY = APP === "admin" ? "advot-admin-auth" : "advot-client-auth";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = Boolean(url && key);

export const supabase = configured
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: STORAGE_KEY } })
  : null;

// Sign out that can never hang: wipe this site's stored session right away, tell the server in the
// background (best effort, max 1.5s), then reload to the sign-in screen.
export function signOut() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith(STORAGE_KEY) || k.startsWith("booking-auth")) localStorage.removeItem(k);
    }
    sessionStorage.removeItem("admin-tab");
  } catch {}
  const done = () => { window.location.hash = ""; window.location.reload(); };
  Promise.race([supabase.auth.signOut({ scope: "local" }).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]).then(done, done);
}

export const TZ = "Asia/Jerusalem";
// Peach payment page (campaign "wW7Pnuhjg"). Payment is required: a booking is confirmed only after it.
const PEACH_CAMPAIGN = "wW7Pnuhjg";
const PAYMENT_SUM = null;          // e.g. 150 to pre-fill the sum (ILS); null = the campaign's own setting
export const PAY_MINUTES = 15;     // how long an unpaid booking keeps its slot (matches book_slot)
// "מטפל" / "מטפלת" / "מטפל/ת" by gender
export const therapistWord = (g) => L(g === "male" ? "מטפל" : g === "female" ? "מטפלת" : "מטפל/ת", "Therapist");
const f = (opts) => new Intl.DateTimeFormat(isEn() ? "en-GB" : "he-IL", { timeZone: TZ, ...opts });
export const fmtTime = (d) => f({ hour: "2-digit", minute: "2-digit" }).format(new Date(d));
export const fmtDate = (d) => f({ day: "numeric", month: "long" }).format(new Date(d));
export const fmtDateShort = (d) => f({ day: "numeric", month: isEn() ? "short" : "numeric" }).format(new Date(d));
export const fmtWeekday = (d) => f({ weekday: "long" }).format(new Date(d));
export const fmtFull = (d) => f({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(d));
export const fmtNow = (d) => f({ weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);

// Israel-local calendar date as YYYY-MM-DD
export const localKey = (d) => {
  const p = Object.fromEntries(f({ year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

// Convert Israel-local "YYYY-MM-DD" + "HH:MM" to a real Date (handles DST).
export function israelToDate(dateStr, timeStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(f({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
    const asLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += Date.UTC(y, m - 1, d, hh, mm) - asLocal;
  }
  return new Date(guess);
}

// Sunday (Israel time) of the week containing d, as "YYYY-MM-DD"
export function weekStartKey(d = new Date()) {
  const key = localKey(d);
  const dt = new Date(key + "T12:00:00Z");
  dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay());
  return dt.toISOString().slice(0, 10);
}
export function addDays(key, n) {
  const dt = new Date(key + "T12:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

export const daysUntil = (d) => {
  const a = new Date(localKey(new Date()) + "T00:00:00Z");
  const b = new Date(localKey(d) + "T00:00:00Z");
  return Math.round((b - a) / 86400000);
};

// the organization's phone, for clients who need help
export const ORG_PHONE = "055-3103101";
export const ORG_WA = "https://wa.me/972553103101";

export const phoneDisplay = (p) => (p?.startsWith("972") ? "0" + p.slice(3) : p ?? "");
export const waLink = (phone, text) => `https://wa.me/${encodeURIComponent(phone)}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

// code → text, or [Hebrew, English] for messages a client can see
const MESSAGES = {
  NEED_FIRST: ["יש למלא שם פרטי.", "Enter your first name."],
  NEED_LAST: ["יש למלא שם משפחה.", "Enter your last name."],
  NEED_EMAIL: ["יש למלא כתובת אימייל.", "Enter your email address."],
  NEED_PHONE: ["יש למלא מספר טלפון.", "Enter your phone number."],
  BAD_EMAIL: ["כתובת האימייל אינה תקינה. לדוגמה: name@example.com", "This email address is not valid. Example: name@example.com"],
  NEED_CODE: ["יש להקליד את 6 הספרות שבמייל.", "Enter the 6 digits from the email."],
  WRONG_CODE: ["הקוד אינו נכון. בדקו את הספרות במייל האחרון ששלחנו.", "This code is not correct. Check the digits in the latest email we sent."],
  CODE_EXPIRED: ["הקוד כבר לא בתוקף. בקשו קוד חדש.", "This code is no longer valid. Ask for a new one."],
  CODE_NOT_SENT: ["לא הצלחנו לשלוח את המייל. בדקו את הכתובת ונסו שוב.", "We couldn't send the email. Check the address and try again."],
  INVALID_CREDENTIALS: ["הפרטים שהוזנו אינם תואמים. בדקו את השם ומספר הטלפון.", "These details don't match. Check your name and phone number."],
  TOO_MANY_ATTEMPTS: ["יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.", "Too many attempts. Try again in a few minutes."],
  INVALID_INPUT: ["חלק מהפרטים חסרים או אינם תקינים.", "Some details are missing or not valid."],
  PHONE_EXISTS: ["מספר הטלפון הזה כבר רשום במערכת. אפשר להתחבר.", "This phone number is already registered. You can sign in."],
  EMAIL_EXISTS: ["כתובת המייל הזו כבר רשומה במערכת.", "This email address is already registered."],
  SLOT_TAKEN: ["השעה הזו נתפסה הרגע. בחרו שעה אחרת.", "This time was just taken. Choose another one."],
  SLOT_UNAVAILABLE: ["השעה הזו כבר לא זמינה.", "This time is no longer available."],
  WEEK_LIMIT: ["כבר יש לך פגישה בשבוע הזה. אפשר לקבוע פגישה אחת בשבוע.", "You already have an appointment this week. You can book one per week."],
  NOT_PAID: ["התור עוד לא שולם.", "This appointment hasn't been paid for yet."],
  CANNOT_CANCEL: ["ניתן לבטל עד 24 שעות לפני הטיפול. לביטול מאוחר יותר צרו קשר עם הארגון.", "You can cancel up to 24 hours before the session. For a later cancellation, contact Advot."],
  INVALID_PHONE: ["יש להזין מספר טלפון ישראלי תקין (למשל 050-1234567).", "Enter a valid Israeli phone number, for example 050-1234567."],
  INVALID_EMAIL: ["כתובת המייל אינה תקינה או שאינה יכולה לקבל מיילים.", "This email address is not valid or cannot receive mail."],
  PENDING_EXISTS: ["יש לך כבר תור שממתין לתשלום. יש להשלים את התשלום או לבטל אותו לפני שמירת תור נוסף.", "You already have an appointment waiting for payment. Pay for it or cancel it before booking another."],
  SESSION_REPLACED: ["נכנסת לחשבון ממכשיר או חלון אחר, ולכן החיבור כאן נותק. יש להתחבר מחדש.", "You signed in from another device or window, so this one was signed out. Sign in again."],
  HAS_FUTURE_BOOKINGS: "יש למטפל/ת תורים עתידיים. יש לבטל אותם קודם, או לחסום את המטפל/ת.",
  SLOT_HELD: ["מישהו אחר בוחר בשעה הזו כרגע. נסו שעה אחרת או חזרו בעוד כמה דקות.", "Someone else is choosing this time right now. Try another time, or come back in a few minutes."],
  NOT_AUTHORIZED: ["אין הרשאה לפעולה זו.", "You don't have permission to do this."],
  TREATMENT_REQUIRED: ["יש לבחור סוג טיפול.", "Choose a treatment type."],
  INVALID_TREATMENT: ["סוג הטיפול שנבחר אינו זמין אצל המטפל/ת הזה/ו.", "This therapist doesn't offer the treatment type you chose."],
  duplicate: "השם הזה כבר קיים ברשימה.",
};
export function errText(e) {
  const code = typeof e === "string" ? e : e?.error ?? e?.message ?? "";
  for (const k of Object.keys(MESSAGES)) if (String(code).includes(k)) return Array.isArray(MESSAGES[k]) ? L(...MESSAGES[k]) : MESSAGES[k];
  return L("משהו השתבש. נסו שוב.", "Something went wrong. Try again.");
}

export async function callAuth(payload) {
  const res = await fetch(`${url}/functions/v1/client-auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw body;
  if (!body.token_hash) return body;   // registration, first call: a code was emailed, nobody is signed in yet
  const { error } = await supabase.auth.verifyOtp({ token_hash: body.token_hash, type: "email" });
  if (error) throw error;
  await supabase.rpc("claim_session");   // this window becomes the only one allowed to act on the account
}

export async function sendCancelAlert(cancellationId) {
  if (!cancellationId) return;
  try { await supabase.functions.invoke("cancel-alert", { body: { cancellation_id: cancellationId } }); } catch {}
}

export async function sendConfirmation(bookingId, force = false) {
  const { data, error } = await supabase.functions.invoke("send-confirmation", { body: { booking_id: bookingId, force } });
  if (error) throw error;
  return data;
}

// Link to the Peach payment page for one booking. Peach calls payment-verify after a successful payment
// (webhook) and sends the client back to #/paid/<id>, where the site checks the payment again.
export function paymentLink(bookingId, p) {
  const site = window.location.origin + window.location.pathname;
  const q = new URLSearchParams({
    redirect_url: `${site}#/paid/${bookingId}`,
    back_url: site,
    webhook: `${url}/functions/v1/payment-verify?ref=${bookingId}`,
    booking_ref: bookingId,
    first_name: p?.first_name ?? "", last_name: p?.last_name ?? "",
    email: p?.email ?? "", telephone: phoneDisplay(p?.phone),
  });
  if (PAYMENT_SUM) { q.set("sum", String(PAYMENT_SUM)); q.set("currency", "ILS"); }
  return `https://www.peach-in.com/cmp/iframe/${PEACH_CAMPAIGN}?${q}`;
}

// asks the server to look the payment up in Peach → { status: confirmed | pending | expired | not_found }
export async function verifyPayment(bookingId) {
  const res = await fetch(`${url}/functions/v1/payment-verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ booking_id: bookingId }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw body;
  return body;
}

// ---------- share a booking: WhatsApp-to-self and calendar ----------
const org = () => L("אדוות - ארגון משפחות הפצועים", "Advot");
const siteUrl = () => window.location.origin + window.location.pathname;

// b: { starts_at, ends_at, therapist_name, therapist_gender, treatment_name }
export function bookingText(b) {
  return [
    L("התור שלי באדוות ✅", "My appointment at Advot ✅"),
    "",
    `📅 ${fmtFull(b.starts_at)}`,
    `🕐 ${fmtTime(b.starts_at)}–${fmtTime(b.ends_at)}`,
    `👤 ${therapistWord(b.therapist_gender)}: ${b.therapist_name}`,
    b.treatment_name ? `🔹 ${L("סוג טיפול", "Treatment")}: ${b.treatment_name}` : null,
    "",
    `${L("ניתן לבטל עד 24 שעות לפני הטיפול", "You can cancel up to 24 hours before the session")}: ${siteUrl()}`,
  ].filter((l) => l !== null).join("\n");
}

const calStamp = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const calTitle = (b) => `${L("טיפול באדוות", "Session at Advot")}${b.treatment_name ? ` – ${b.treatment_name}` : ""}`;
const calDetails = (b) => `${therapistWord(b.therapist_gender)}: ${b.therapist_name}\n${L("ניתן לבטל עד 24 שעות לפני הטיפול", "You can cancel up to 24 hours before the session")}: ${siteUrl()}\n${org()}`;

export function googleCalendarUrl(b) {
  const q = new URLSearchParams({
    action: "TEMPLATE", text: calTitle(b), dates: `${calStamp(b.starts_at)}/${calStamp(b.ends_at)}`,
    details: calDetails(b), ctz: TZ,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function downloadIcs(b) {
  const esc = (t) => t.replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Advot//Booking//HE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${calStamp(b.starts_at)}-${Math.random().toString(36).slice(2)}@advot`,
    `DTSTAMP:${calStamp(new Date())}`, `DTSTART:${calStamp(b.starts_at)}`, `DTEND:${calStamp(b.ends_at)}`,
    `SUMMARY:${esc(calTitle(b))}`, `DESCRIPTION:${esc(calDetails(b))}`,
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", `DESCRIPTION:${esc(calTitle(b))}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  a.download = "advot-appointment.ics";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
