// "I paid but it was not recognised": emails the organization a client's report with a picture of the payment
// confirmation. The database checks the session, the owner and that each booking is reported once, and keeps the
// time reserved meanwhile. The picture is only attached to the email; it is not stored. Nothing is confirmed here:
// an admin marks the booking as paid, or payment-verify finds the payment in Peach.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";
import { sendPaymentReport } from "../_shared/email.ts";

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

const MAX_BYTES = 5 * 1024 * 1024;
// by content, not by the name or type the sender claims
function kindOf(b: Uint8Array): { ext: string; type: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", type: "image/jpeg" };
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { ext: "pdf", type: "application/pdf" };
  return null;
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "METHOD" });
  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return reply(401, { error: "NOT_AUTHORIZED" });
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES + 100_000) return reply(413, { error: "BAD_FILE" });

    const form = await req.formData().catch(() => null);
    const id = form?.get("booking_id"), file = form?.get("file");
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return reply(400, { error: "BAD_REQUEST" });
    if (!(file instanceof File) || !file.size || file.size > MAX_BYTES) return reply(400, { error: "BAD_FILE" });
    const bytes = new Uint8Array(await file.arrayBuffer()), kind = kindOf(bytes);
    if (!kind) return reply(400, { error: "BAD_FILE" });

    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data: before, error } = await client.rpc("claim_payment_report", { p_booking_id: id });
    if (error) return reply(409, { error: error.message });
    if (!before) return reply(200, { sent: true, already: true });
    try { await sendPaymentReport(admin, id, { filename: `payment.${kind.ext}`, content: bytes, contentType: kind.type }); } catch (e) {
      // not sent: allow another try, with the time that was left
      await admin.from("bookings").update({ payment_reported_at: null, payment_expires_at: before }).eq("id", id).eq("status", "pending_payment");
      throw e;
    }
    return reply(200, { sent: true });
  } catch (e) {
    console.error("payment-report error", safeErr(e));
    return reply(500, { error: "SEND_FAILED" });
  }
});
