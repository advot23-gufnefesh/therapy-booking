import { createClient } from "@supabase/supabase-js";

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
const PAYMENT_SUM = null;          // the sum is fixed in the Peach campaign, so it is not sent in the link
export const SESSION_PRICE = 40;   // ILS, shown to clients; the server refuses less (secret PEACH_MIN_AMOUNT)
export const PAY_MINUTES = 15;     // how long an unpaid booking keeps its slot (matches book_slot)
// "מטפל" / "מטפלת" / "מטפל/ת" by gender
export const therapistWord = (g) => (g === "male" ? "מטפל" : g === "female" ? "מטפלת" : "מטפל/ת");
const f = (opts) => new Intl.DateTimeFormat("he-IL", { timeZone: TZ, ...opts });
export const fmtTime = (d) => f({ hour: "2-digit", minute: "2-digit" }).format(new Date(d));
export const fmtDate = (d) => f({ day: "numeric", month: "long" }).format(new Date(d));
export const fmtDateShort = (d) => f({ day: "numeric", month: "numeric" }).format(new Date(d));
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

const MESSAGES = {
  INVALID_CREDENTIALS: "הפרטים שהוזנו אינם תואמים. בדקו את השם ומספר הטלפון.",
  TOO_MANY_ATTEMPTS: "יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.",
  INVALID_INPUT: "חלק מהפרטים חסרים או אינם תקינים.",
  PHONE_EXISTS: "מספר הטלפון הזה כבר רשום במערכת. אפשר להתחבר.",
  EMAIL_EXISTS: "כתובת המייל הזו כבר רשומה במערכת.",
  SLOT_TAKEN: "השעה הזו נתפסה הרגע. בחרו שעה אחרת.",
  SLOT_UNAVAILABLE: "השעה הזו כבר לא זמינה.",
  WEEK_LIMIT: "כבר יש לך פגישה בשבוע הזה. אפשר לקבוע פגישה אחת בשבוע.",
  NOT_PAID: "התור עוד לא שולם.",
  CANNOT_CANCEL: "ניתן לבטל עד 24 שעות לפני הטיפול. לביטול מאוחר יותר צרו קשר עם הארגון.",
  INVALID_PHONE: "יש להזין מספר טלפון ישראלי תקין (למשל 050-1234567).",
  INVALID_EMAIL: "כתובת המייל אינה תקינה או שאינה יכולה לקבל מיילים.",
  PENDING_EXISTS: "יש לך כבר תור שממתין לתשלום. יש להשלים את התשלום או לבטל אותו לפני שמירת תור נוסף.",
  SESSION_REPLACED: "נכנסת לחשבון ממכשיר או חלון אחר, ולכן החיבור כאן נותק. יש להתחבר מחדש.",
  HAS_FUTURE_BOOKINGS: "יש למטפל/ת תורים עתידיים. יש לבטל אותם קודם, או לחסום את המטפל/ת.",
  SLOT_HELD: "מישהו אחר בוחר בשעה הזו כרגע. נסו שעה אחרת או חזרו בעוד כמה דקות.",
  NOT_AUTHORIZED: "אין הרשאה לפעולה זו.",
  TREATMENT_REQUIRED: "יש לבחור סוג טיפול.",
  INVALID_TREATMENT: "סוג הטיפול שנבחר אינו זמין אצל המטפל/ת הזה/ו.",
  duplicate: "השם הזה כבר קיים ברשימה.",
};
export function errText(e) {
  const code = typeof e === "string" ? e : e?.error ?? e?.message ?? "";
  for (const k of Object.keys(MESSAGES)) if (String(code).includes(k)) return MESSAGES[k];
  return "משהו השתבש. נסו שוב.";
}

export async function callAuth(payload) {
  const res = await fetch(`${url}/functions/v1/client-auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw body;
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
const ORG = "אדוות - ארגון משפחות הפצועים";
const siteUrl = () => window.location.origin + window.location.pathname;

// b: { starts_at, ends_at, therapist_name, therapist_gender, treatment_name }
export function bookingText(b) {
  return [
    `התור שלי באדוות ✅`,
    "",
    `📅 ${fmtFull(b.starts_at)}`,
    `🕐 ${fmtTime(b.starts_at)}–${fmtTime(b.ends_at)}`,
    `👤 ${therapistWord(b.therapist_gender)}: ${b.therapist_name}`,
    b.treatment_name ? `🔹 סוג טיפול: ${b.treatment_name}` : null,
    "",
    `ניתן לבטל עד 24 שעות לפני הטיפול: ${siteUrl()}`,
  ].filter((l) => l !== null).join("\n");
}

const calStamp = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const calTitle = (b) => `טיפול באדוות${b.treatment_name ? ` – ${b.treatment_name}` : ""}`;
const calDetails = (b) => `${therapistWord(b.therapist_gender)}: ${b.therapist_name}\nניתן לבטל עד 24 שעות לפני הטיפול: ${siteUrl()}\n${ORG}`;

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
