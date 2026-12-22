// Booking confirmation email, sent from the organization's Gmail account.
// Secrets (Supabase → Edge Functions → Secrets, never in git): GMAIL_USER, GMAIL_APP_PASSWORD
import nodemailer from "npm:nodemailer@6.9.16";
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
    .select("id, status, slots(starts_at, ends_at, therapists(name, gender)), profiles(first_name, last_name, email), treatment_types(name)")
    .eq("id", bookingId).maybeSingle();
  if (error || !b) throw new Error("NOT_FOUND");
  if (b.status !== "confirmed") throw new Error("NOT_PAID");

  const slot = b.slots, prof = b.profiles, treatment = b.treatment_types?.name as string | undefined;
  const g = slot.therapists.gender;
  const tLabel = g === "male" ? "מטפל" : g === "female" ? "מטפלת" : "מטפל/ת";
  const date = fmt(slot.starts_at, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = `${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}–${fmt(slot.ends_at, { hour: "2-digit", minute: "2-digit" })}`;

  const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe4ed">
<tr><td align="center" style="padding:24px 32px 18px;border-bottom:4px solid #0d5c9e"><img src="${LOGO}" alt="${esc(CLINIC)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 12px">שלום ${esc(prof.first_name)},</p>
<p style="margin:0 0 20px">התשלום התקבל והתור שלך נקבע. אלה הפרטים:</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f2f6fa;border-radius:12px;padding:16px 20px;border-right:4px solid #0d5c9e">
<tr><td style="padding:6px 0;color:#5f7286">תאריך</td><td style="padding:6px 0;font-weight:bold">${esc(date)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">שעה</td><td style="padding:6px 0;font-weight:bold">${esc(time)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">${tLabel}</td><td style="padding:6px 0;font-weight:bold">${esc(slot.therapists.name)}</td></tr>
${treatment ? `<tr><td style="padding:6px 0;color:#5f7286">סוג טיפול</td><td style="padding:6px 0;font-weight:bold">${esc(treatment)}</td></tr>` : ""}
<tr><td style="padding:6px 0;color:#5f7286">תשלום</td><td style="padding:6px 0;font-weight:bold;color:#1a7f4b">✓ התקבל</td></tr>
</table>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px"><strong>ניתן לבטל עד 24 שעות לפני הטיפול</strong> <a href="${SITE}" style="color:#0d5c9e">דרך האתר</a>, ולקבוע מועד חדש.</p>
<p style="margin:24px 0 0;font-size:14px;color:#5f7286">${esc(CLINIC)}</p>
</td></tr></table></td></tr></table></body></html>`;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
  });
  await transporter.sendMail({
    from: `"${CLINIC.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`,
    to: prof.email,
    subject: `אישור תור – ${date} ${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}`,
    html,
    text: `שלום ${prof.first_name}, התשלום התקבל והתור שלך נקבע: ${date}, ${time}, ${tLabel}: ${slot.therapists.name}${treatment ? `, ${treatment}` : ""}. ניתן לבטל עד 24 שעות לפני הטיפול דרך האתר: ${SITE}`,
  });
  await admin.from("bookings").update({ confirmation_sent_at: new Date().toISOString() }).eq("id", bookingId);
}

/** One-time code that proves the email address during registration. Holds no name: nobody is verified yet. */
export async function sendSignupCode(to: string, code: string) {
  const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe4ed">
<tr><td align="center" style="padding:24px 32px 18px;border-bottom:4px solid #0d5c9e"><img src="${LOGO}" alt="${esc(CLINIC)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 16px">זה הקוד להשלמת ההרשמה לאתר התורים:</p>
<p dir="ltr" style="margin:0 0 16px;background:#f2f6fa;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:8px">${esc(code)}</p>
<p style="margin:0">הקוד בתוקף ל-10 דקות. אין למסור אותו לאף אחד.</p>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px">לא ביקשת להירשם? אפשר להתעלם מההודעה, ולא ייפתח חשבון.</p>
</td></tr></table></td></tr></table></body></html>`;
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
  });
  await transporter.sendMail({
    from: `"${CLINIC.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`,
    to, subject: `קוד ההרשמה שלך: ${code}`, html,
    text: `קוד ההרשמה לאתר התורים של אדוות: ${code}. הקוד בתוקף ל-10 דקות. לא ביקשת להירשם? אפשר להתעלם מההודעה.`,
  });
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
  const by = c.cancelled_by === "admin" ? "בוטל על ידי מנהל" : "בוטל על ידי המטופל/ת";
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5f7286">${k}</td><td style="padding:6px 0;font-weight:bold">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #dbe4ed">
<tr><td style="padding:28px 32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 6px;font-size:20px;font-weight:bold;color:#b23b3b">⚠ טיפול בוטל – יש להחזיר תשלום</p>
<p style="margin:0 0 18px;color:#5f7286">${by}</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#fbeaea;border-radius:12px;padding:16px 20px;border-right:4px solid #b23b3b">
${row("מטופל/ת", `${c.first_name ?? ""} ${c.last_name ?? ""}`)}${row("טלפון", phone)}${row("מייל", c.email ?? "")}
${row("מועד הטיפול", when)}${row("מטפל/ת", c.therapist_name ?? "")}${c.treatment_name ? row("סוג טיפול", c.treatment_name) : ""}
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
