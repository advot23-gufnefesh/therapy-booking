// Sends the booking confirmation email from the clinic Gmail account.
// Secrets (set in Supabase → Edge Functions → Secrets, never in git):
//   GMAIL_USER          the sending address
//   GMAIL_APP_PASSWORD  a Google "App password" for that account
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED.includes("*") ? "*" : (ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", ...opts }).format(new Date(iso));

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "METHOD" });

  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return reply(401, { error: "NOT_AUTHORIZED" });

    const { booking_id, force } = await req.json().catch(() => ({}));
    if (typeof booking_id !== "string" || !/^[0-9a-f-]{36}$/i.test(booking_id)) {
      return reply(400, { error: "BAD_REQUEST" });
    }

    const { data: isAdminRow } = await admin.from("admins").select("user_id").eq("user_id", u.user.id).maybeSingle();
    const { data: b } = await admin.from("bookings")
      .select("id, client_id, confirmation_sent_at, slots(starts_at, ends_at, therapists(name, gender)), profiles(first_name, last_name, email), treatment_types(name)")
      .eq("id", booking_id).maybeSingle();

    // A client may only trigger an email for their own booking.
    if (!b || (b.client_id !== u.user.id && !isAdminRow)) return reply(404, { error: "NOT_FOUND" });
    if (b.confirmation_sent_at && !(isAdminRow && force)) return reply(200, { already_sent: true });

    // deno-lint-ignore no-explicit-any
    const slot = b.slots as any, prof = b.profiles as any, treatment = (b.treatment_types as any)?.name as string | undefined;
    const g = slot.therapists.gender;
    const tLabel = g === "male" ? "מטפל" : g === "female" ? "מטפלת" : "מטפל/ת";
    const payUrl = "https://www.peach-in.com/cmp/wW7Pnuhjg";
    const clinic = "אדוות - ארגון משפחות הפצועים";
    const logo = "https://advot23-gufnefesh.github.io/therapy-booking/logo-wide.png";
    const date = fmt(slot.starts_at, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = `${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}–${fmt(slot.ends_at, { hour: "2-digit", minute: "2-digit" })}`;

    const html = `<!doctype html><html dir="rtl" lang="he"><body style="margin:0;background:#f2f6fa;font-family:Arial,Helvetica,sans-serif;color:#14263a">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #dbe4ed">
<tr><td align="center" style="padding:24px 32px 18px;border-bottom:4px solid #0d5c9e"><img src="${logo}" alt="${esc(clinic)}" width="200" style="display:block;width:200px;max-width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.7">
<p style="margin:0 0 12px">שלום ${esc(prof.first_name)},</p>
<p style="margin:0 0 20px">התור שלך נקבע בהצלחה. אלה הפרטים:</p>
<table cellpadding="0" cellspacing="0" style="width:100%;background:#f2f6fa;border-radius:12px;padding:16px 20px;border-right:4px solid #0d5c9e">
<tr><td style="padding:6px 0;color:#5f7286">תאריך</td><td style="padding:6px 0;font-weight:bold">${esc(date)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">שעה</td><td style="padding:6px 0;font-weight:bold">${esc(time)}</td></tr>
<tr><td style="padding:6px 0;color:#5f7286">${tLabel}</td><td style="padding:6px 0;font-weight:bold">${esc(slot.therapists.name)}</td></tr>
${treatment ? `<tr><td style="padding:6px 0;color:#5f7286">סוג טיפול</td><td style="padding:6px 0;font-weight:bold">${esc(treatment)}</td></tr>` : ""}
</table>
<table cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td style="background:#1d9bd8;border-radius:10px">
<a href="${payUrl}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:16px">לתשלום עבור הטיפול</a></td></tr></table>
<p style="margin:8px 0 0;color:#5f7286;font-size:13px">התשלום אינו חובה לקביעת התור – אפשר לשלם עכשיו או בהמשך.</p>
<p style="margin:20px 0 0;color:#5f7286;font-size:14px"><strong>ניתן לבטל עד 24 שעות לפני הטיפול</strong> דרך האתר, ולקבוע מועד חדש.</p>
<p style="margin:24px 0 0;font-size:14px;color:#5f7286">${esc(clinic)}</p>
</td></tr></table></td></tr></table></body></html>`;

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: Deno.env.get("GMAIL_USER")!, pass: Deno.env.get("GMAIL_APP_PASSWORD")! },
    });
    await transporter.sendMail({
      from: `"${clinic.replace(/"/g, "")}" <${Deno.env.get("GMAIL_USER")}>`,
      to: prof.email,
      subject: `אישור תור – ${date} ${fmt(slot.starts_at, { hour: "2-digit", minute: "2-digit" })}`,
      html,
      text: `שלום ${prof.first_name}, התור שלך נקבע: ${date}, ${time}, ${tLabel}: ${slot.therapists.name}${treatment ? `, ${treatment}` : ""}. לתשלום (לא חובה): ${payUrl}. ניתן לבטל עד 24 שעות לפני הטיפול דרך האתר.`,
    });

    await admin.from("bookings").update({ confirmation_sent_at: new Date().toISOString() }).eq("id", booking_id);
    return reply(200, { sent: true });
  } catch (e) {
    console.error("send-confirmation error", e);
    return reply(500, { error: "SEND_FAILED" });
  }
});
