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
