// (Re)sends the confirmation email of a paid (confirmed) booking. Used by the admin "resend" button.
// The first email is sent automatically by payment-verify once the payment is confirmed.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";
import { sendBookingEmail } from "../_shared/email.ts";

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
      .select("id, client_id, status, confirmation_sent_at")
      .eq("id", booking_id).maybeSingle();

    // A client may only trigger an email for their own booking.
    if (!b || (b.client_id !== u.user.id && !isAdminRow)) return reply(404, { error: "NOT_FOUND" });
    if (b.confirmation_sent_at && !(isAdminRow && force)) return reply(200, { already_sent: true });

    if (b.status !== "confirmed") return reply(409, { error: "NOT_PAID" });
    await sendBookingEmail(admin, booking_id);
    return reply(200, { sent: true });
  } catch (e) {
    console.error("send-confirmation error", safeErr(e));
    return reply(500, { error: "SEND_FAILED" });
  }
});
