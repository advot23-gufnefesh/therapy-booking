// Emails the organization when a booking is cancelled (refund reminder).
// Called by the client site right after a cancellation, and by the admin site for admin cancellations.
// The caller must be the client who cancelled, or an admin. Each cancellation is emailed once.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";
import { sendCancelAlert } from "../_shared/email.ts";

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
    const { cancellation_id } = await req.json().catch(() => ({}));
    if (typeof cancellation_id !== "string" || !/^[0-9a-f-]{36}$/i.test(cancellation_id)) return reply(400, { error: "BAD_REQUEST" });

    const { data: c } = await admin.from("cancellations").select("id, client_id, cancelled_at, notified_at").eq("id", cancellation_id).maybeSingle();
    const { data: isAdmin } = await admin.from("admins").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!c || (c.client_id !== u.user.id && !isAdmin)) return reply(404, { error: "NOT_FOUND" });
    if (c.notified_at) return reply(200, { sent: false, already: true });
    await sendCancelAlert(admin, cancellation_id);
    return reply(200, { sent: true });
  } catch (e) {
    console.error("cancel-alert error", safeErr(e));
    return reply(500, { error: "SEND_FAILED" });
  }
});
