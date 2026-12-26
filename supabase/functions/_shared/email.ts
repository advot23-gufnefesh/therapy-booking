// Booking confirmation email, sent from the organization's Gmail account.
// Secrets (Supabase → Edge Functions → Secrets, never in git): GMAIL_USER, GMAIL_APP_PASSWORD
import nodemailer from "npm:nodemailer@6.9.16";
import { Buffer } from "node:buffer";
// deno-lint-ignore no-explicit-any
type Admin = any;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", ...opts }).format(new Date(iso));

const CLINIC = "אדוות - ארגון משפחות הפצועים";
const LOGO = "https://advot23-gufnefesh.github.io/therapy-booking/logo-wide.png";
const SITE = "https://advot23-gufnefesh.github.io/therapy-booking/";

/** Sends the confirmation for a confirmed booking and records confirmation_sent_at. */
export async function sendBookingEmail(admin: Admin, bookingId: string) {
  const { data: b, error } = await admin.from("bookings")
    .select("id, status, rescheduled_at, slots(starts_at, ends_at, therapists(name, gender)), profiles(first_name, last_name, email), treatment_types(name)")
    .eq("id", bookingId).maybeSingle();
  if (error || !b) throw new Error("NOT_FOUND");
  if (b.status !== "confirmed") throw new Error("NOT_PAID");

  const slot = b.slots, prof = b.profiles, treatment = b.treatment_types?.name as string | undefined;
  const moved = Boolean(b.rescheduled_at);   // the time was changed: same email, different opening
  const g = slot.therapists.gender;
  const tLabel = g === "male" ? "מטפל" : g === "female" ? "מטפלת" : "אצל";
  const date = fmt(slot.starts_at, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = `${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}–${fmt(slot.ends_at, { hour: "2-digit", minute: "2-digit" })}`;

  const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe4ed">
<tr><td align="center" style="padding:24px 32px 18px;border-bottom:4px solid #0d5c9e"><img src="${LOGO}" alt="${esc(CLINIC)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 12px">שלום ${esc(prof.first_name)},</p>
<p style="margin:0 0 20px">${moved ? "מועד הטיפול שלך עודכן. אלה הפרטים החדשים:" : "התשלום התקבל והטיפול שלך נקבע. אלה הפרטים:"}</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f2f6fa;border-radius:12px;padding:16px 20px;border-right:4px solid #0d5c9e">
<tr><td style="padding:6px 0;color:#5f7286">תאריך</td><td style="padding:6px 0;font-weight:bold">${esc(date)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">שעה</td><td style="padding:6px 0;font-weight:bold">${esc(time)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">${tLabel}</td><td style="padding:6px 0;font-weight:bold">${esc(slot.therapists.name)}</td></tr>
${treatment ? `<tr><td style="padding:6px 0;color:#5f7286">סוג טיפול</td><td style="padding:6px 0;font-weight:bold">${esc(treatment)}</td></tr>` : ""}
<tr><td style="padding:6px 0;color:#5f7286">תשלום</td><td style="padding:6px 0;font-weight:bold;color:#1a7f4b">✓ התקבל</td></tr>
</table>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px"><strong>אפשר לשנות מועד או לבטל עד 24 שעות לפני הטיפול</strong> <a href="${SITE}" style="color:#0d5c9e">דרך האתר</a>.</p>
<p style="margin:24px 0 0;font-size:14px;color:#5f7286">${esc(CLINIC)}</p>
</td></tr></table></td></tr></table></body></html>`;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
  });
  await transporter.sendMail({
    from: `"${CLINIC.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`,
    to: prof.email,
    subject: `${moved ? "מועד הטיפול עודכן" : "אישור טיפול"}: ${date} ${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}`,
    html,
    text: `שלום ${prof.first_name}, ${moved ? "מועד הטיפול שלך עודכן" : "התשלום התקבל והטיפול שלך נקבע"}: ${date}, ${time}, ${tLabel}: ${slot.therapists.name}${treatment ? `, ${treatment}` : ""}. אפשר לשנות מועד או לבטל עד 24 שעות לפני הטיפול דרך האתר: ${SITE}`,
  });
  await admin.from("bookings").update({ confirmation_sent_at: new Date().toISOString() }).eq("id", bookingId);
}

type Attachment = { filename: string; content: Uint8Array; contentType: string };
async function send(to: string, subject: string, html: string, text: string, files: Attachment[] = []) {
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
  });
  await transporter.sendMail({ from: `"${CLINIC.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`, to, subject, html, text,
    attachments: files.map((f) => ({ ...f, content: Buffer.from(f.content) })) });
}
const page = (inner: string) => `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe4ed">
<tr><td align="center" style="padding:24px 32px 18px;border-bottom:4px solid #0d5c9e"><img src="${LOGO}" alt="${esc(CLINIC)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.7">${inner}</td></tr></table></td></tr></table></body></html>`;

/** One-time code that proves the email address, for registering or for choosing a password. Holds no name. */
export async function sendCode(to: string, code: string, kind: "register" | "reset") {
  const [subject, lead, ignore] = kind === "register"
    ? ["קוד ההרשמה שלך", "זה הקוד להשלמת ההרשמה לאתר הטיפולים:", "לא ביקשת להירשם? אפשר להתעלם מההודעה, ולא ייפתח חשבון."]
    : ["קוד לבחירת סיסמה", "זה הקוד לבחירת סיסמה באתר הטיפולים:", "לא ביקשת לבחור סיסמה? אפשר להתעלם מההודעה. החשבון שלך לא השתנה."];
  await send(to, `${subject}: ${code}`, page(`
<p style="margin:0 0 16px">${lead}</p>
<p dir="ltr" style="margin:0 0 16px;background:#f2f6fa;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:8px">${esc(code)}</p>
<p style="margin:0">הקוד בתוקף ל-10 דקות. אין למסור אותו לאף אחד.</p>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px">${ignore}</p>`),
    `${lead} ${code}. הקוד בתוקף ל-10 דקות. אין למסור אותו לאף אחד. ${ignore}`);
}

/** Someone tried to register with an address that already has an account. */
export async function sendAlreadyRegistered(to: string) {
  await send(to, "כבר יש לך חשבון באתר הטיפולים", page(`
<p style="margin:0 0 16px">התקבלה בקשת הרשמה עם כתובת המייל הזו, אבל כבר יש לך חשבון.</p>
<p style="margin:0 0 16px">אפשר <a href="${SITE}" style="color:#0d5c9e;font-weight:bold">להיכנס לאתר</a>. אם עוד לא בחרת סיסמה, או ששכחת אותה, יש במסך הכניסה קישור לבחירת סיסמה חדשה.</p>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px">לא ביקשת להירשם? אפשר להתעלם מההודעה.</p>`),
    `התקבלה בקשת הרשמה עם כתובת המייל הזו, אבל כבר יש לך חשבון. לכניסה או לבחירת סיסמה: ${SITE}. לא ביקשת להירשם? אפשר להתעלם מההודעה.`);
}

/** Tells the organization that a client will not come to a treatment that is less than 24 hours away. Nothing is cancelled. */
export async function sendAbsenceAlert(admin: Admin, bookingId: string) {
  const { data: b, error } = await admin.from("bookings")
    .select("id, slots(starts_at, therapists(name)), profiles(first_name, last_name, phone, email), treatment_types(name)").eq("id", bookingId).maybeSingle();
  if (error || !b) throw new Error("NOT_FOUND");
  const p = b.profiles, name = `${p.first_name} ${p.last_name}`, phone = p.phone.startsWith("972") ? "0" + p.phone.slice(3) : p.phone;
  const when = `${fmt(b.slots.starts_at, { weekday: "long", day: "numeric", month: "long" })} ${fmt(b.slots.starts_at, { hour: "2-digit", minute: "2-digit" })}`;
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5f7286">${k}</td><td style="padding:6px 0;font-weight:bold">${esc(v)}</td></tr>`;
  await send(Deno.env.get("GMAIL_USER")!, `עדכון על אי הגעה: ${name} (${when})`, page(`
<p style="margin:0 0 16px;font-size:20px;font-weight:bold">התקבל עדכון על אי הגעה לטיפול</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f2f6fa;border-radius:12px;padding:16px 20px">
${row("שם", name)}${row("טלפון", phone)}${row("מייל", p.email)}${row("מועד הטיפול", when)}${row("אצל", b.slots.therapists.name)}${b.treatment_types?.name ? row("סוג טיפול", b.treatment_types.name) : ""}</table>
<p style="margin:20px 0 0">הטיפול לא בוטל והשעה לא התפנתה. באתר נכתב שהצוות יחזור לגבי ההמשך, ולא נאמר דבר על החזר.</p>
<p style="margin:16px 0 0"><a href="${ADMIN_SITE}" style="color:#0d5c9e;font-weight:bold">לאתר הניהול</a></p>`),
    `עדכון על אי הגעה: ${name}, ${phone}, ${when}, אצל ${b.slots.therapists.name}. הטיפול לא בוטל והשעה לא התפנתה. ${ADMIN_SITE}`);
}

/** A client says a payment was made but the site did not recognise it. The picture they chose is attached. */
export async function sendPaymentReport(admin: Admin, bookingId: string, file: Attachment) {
  const { data: b, error } = await admin.from("bookings")
    .select("id, payment_expires_at, slots(starts_at, therapists(name)), profiles(first_name, last_name, phone, email), treatment_types(name)").eq("id", bookingId).maybeSingle();
  if (error || !b) throw new Error("NOT_FOUND");
  const p = b.profiles, name = `${p.first_name} ${p.last_name}`, phone = p.phone.startsWith("972") ? "0" + p.phone.slice(3) : p.phone;
  const at = (d: string) => `${fmt(d, { weekday: "long", day: "numeric", month: "long" })} ${fmt(d, { hour: "2-digit", minute: "2-digit" })}`;
  const when = at(b.slots.starts_at), until = at(b.payment_expires_at);
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5f7286">${k}</td><td style="padding:6px 0;font-weight:bold">${esc(v)}</td></tr>`;
  await send(Deno.env.get("GMAIL_USER")!, `דיווח על תשלום שלא נקלט: ${name} (${when})`, page(`
<p style="margin:0 0 16px;font-size:20px;font-weight:bold">התקבל דיווח על תשלום שלא נקלט באתר</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f2f6fa;border-radius:12px;padding:16px 20px">
${row("שם", name)}${row("טלפון", phone)}${row("מייל", p.email)}${row("מועד הטיפול", when)}${row("אצל", b.slots.therapists.name)}${b.treatment_types?.name ? row("סוג טיפול", b.treatment_types.name) : ""}${row("השעה שמורה עד", until)}</table>
<p style="margin:20px 0 0">אישור התשלום שנשלח מצורף למייל. כדאי לוודא ב-Peach שהתשלום התקבל, ואז לסמן את התור כשולם באתר הניהול. בלי סימון, השעה תתפנה במועד שמופיע למעלה.</p>
<p style="margin:16px 0 0"><a href="${ADMIN_SITE}" style="color:#0d5c9e;font-weight:bold">לאתר הניהול</a></p>`),
    `דיווח על תשלום שלא נקלט: ${name}, ${phone}, ${when}, אצל ${b.slots.therapists.name}. אישור התשלום מצורף. כדאי לוודא ב-Peach ולסמן כשולם באתר הניהול. השעה שמורה עד ${until}. ${ADMIN_SITE}`, [file]);
}

const ADMIN_SITE = SITE + "admin/";

/** Emails the organization itself when a paid booking is cancelled, with a reminder to refund. */
export async function sendCancelAlert(admin: Admin, cancellationId: string) {
  const { data: c, error } = await admin.from("cancellations").select("*").eq("id", cancellationId).maybeSingle();
  if (error || !c) throw new Error("NOT_FOUND");
  if (c.notified_at) return;
  const when = `${fmt(c.starts_at, { weekday: "long", day: "numeric", month: "long" })} ${fmt(c.starts_at, { hour: "2-digit", minute: "2-digit" })}`;
  const paid = c.paid_at
    ? `${c.payment_amount ? `₪${c.payment_amount}` : "שולם"}${c.payment_method === "manual" ? " (סומן ידנית)" : " דרך Peach"}${c.payment_txn_id ? ` · עסקה ${c.payment_txn_id}` : ""}`
    : "לא נרשם תשלום";
  const phone = String(c.phone ?? "").startsWith("972") ? "0" + c.phone.slice(3) : c.phone ?? "";
  const by = c.cancelled_by === "admin" ? "בוטל על ידי מנהל" : "בוטל דרך האתר";
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5f7286">${k}</td><td style="padding:6px 0;font-weight:bold">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #dbe4ed">
<tr><td style="padding:28px 32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 6px;font-size:20px;font-weight:bold;color:#b23b3b">⚠ טיפול בוטל – יש להחזיר תשלום</p>
<p style="margin:0 0 18px;color:#5f7286">${by}</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#fbeaea;border-radius:12px;padding:16px 20px;border-right:4px solid #b23b3b">
${row("שם", `${c.first_name ?? ""} ${c.last_name ?? ""}`)}${row("טלפון", phone)}${row("מייל", c.email ?? "")}
${row("מועד הטיפול", when)}${row("אצל", c.therapist_name ?? "")}${c.treatment_name ? row("סוג טיפול", c.treatment_name) : ""}
${row("תשלום", paid)}</table>
<p style="margin:20px 0 0"><strong>תזכורת:</strong> יש לבצע החזר ב-Peach ולסמן "הוחזר" באתר הניהול.</p>
<p style="margin:16px 0 0"><a href="${ADMIN_SITE}" style="color:#0d5c9e;font-weight:bold">לאתר הניהול ←</a></p>
</td></tr></table></td></tr></table></body></html>`;
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
  });
  await transporter.sendMail({
    from: `"${CLINIC.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`,
    to: Deno.env.get("GMAIL_USER")!,
    subject: `ביטול טיפול – החזר תשלום ל${c.first_name ?? ""} ${c.last_name ?? ""} (${when})`,
    html,
    text: `טיפול בוטל (${by}): ${c.first_name} ${c.last_name}, ${phone}, ${when}, ${c.therapist_name}. תשלום: ${paid}. יש לבצע החזר ב-Peach ולסמן "הוחזר" באתר הניהול: ${ADMIN_SITE}`,
  });
  await admin.from("cancellations").update({ notified_at: new Date().toISOString() }).eq("id", cancellationId);
}
