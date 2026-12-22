// Confirms a pending booking once its payment is found in Peach.
//
// Called two ways, both with the booking id:
//   1. by Peach after a successful payment (the "webhook" link parameter):  POST ?ref=<booking id>
//   2. by the client site after returning from the payment page:           POST { booking_id }
// Neither call is trusted on its own: Peach webhooks are not signed, so the payment is always looked up
// in the Peach API with our own key before anything is confirmed.
//
// Secrets (Supabase → Edge Functions → Secrets, never in git):
//   PEACH_API_KEY      API key from Peach → Developer Tools (required)
//   PEACH_MIN_AMOUNT   optional: smallest sum (ILS) accepted as payment for a session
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PEACH_SEARCH = "https://api.peach-in.com/v4/transactions/search";

// deno-lint-ignore no-explicit-any
type Txn = Record<string, any>;

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text().catch(() => "");
  if (!text) return {};
  try { return JSON.parse(text); } catch { /* not JSON */ }
  try { return Object.fromEntries(new URLSearchParams(text)); } catch { return {}; }
}

/** Finds a processed Peach transaction for this booking that has not paid for another booking. */
async function findPayment(bookingId: string, createdAt: string, email: string, refOnly = false): Promise<Txn | null> {
  // tolerate a key pasted with terminal paste markers (ESC[200~ … ESC[201~), spaces, line breaks or "Bearer "
  const key = (Deno.env.get("PEACH_API_KEY") ?? "").replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b./g, "").replace(/^\s*Bearer\s+/i, "").replace(/[\s\p{Cf}]+/gu, "");
  if (!/^[\x21-\x7e]+$/.test(key)) {   // diagnostics only, never the key itself
    const bad = [...key].filter((c) => !/[\x21-\x7e]/.test(c)).map((c) => "U+" + c.codePointAt(0)!.toString(16));
    throw new Error(`PEACH_KEY_INVALID_CHARS len=${key.length} bad=${[...new Set(bad)].slice(0, 5).join(",")} at=${[...key].findIndex((c) => !/[\x21-\x7e]/.test(c))}`);
  }
  const min = Number(Deno.env.get("PEACH_MIN_AMOUNT") ?? "0") || 0;
  const startDate = new Date(new Date(createdAt).getTime() - 10 * 60_000).toISOString();
  const endDate = new Date(Date.now() + 5 * 60_000).toISOString();

  const byRef: Txn[] = [], byEmail: Txn[] = [];
  let paginationKey: unknown = undefined;
  for (let page = 0; page < 5; page++) {
    const res = await fetch(PEACH_SEARCH, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ startDate, endDate, limit: 1000, ...(paginationKey ? { paginationKey } : {}) }),
    });
    if (!res.ok) throw new Error(`PEACH_API_${res.status}`);
    const j = await res.json();
    for (const t of (j.results ?? []) as Txn[]) {
      if (String(t.status ?? "").toLowerCase() !== "processed" || t.isCancelled) continue;
      if (min && Number(t.amount ?? 0) < min) continue;
      const props = Object.values(t.customProperties ?? {}).map(String);
      if (props.includes(bookingId)) byRef.push(t);
      else if (email && String(t.email ?? "").toLowerCase() === email.toLowerCase()) byEmail.push(t);
    }
    paginationKey = j.paginationKey;
    if (!paginationKey || !(j.results ?? []).length) break;
  }

  // a transaction tagged with this booking wins; otherwise the payer's email (pre-filled from the profile)
  for (const t of refOnly ? byRef : [...byRef, ...byEmail]) {
    const id = String(t.transactionId ?? "");
    if (!id) continue;
    const { data: used } = await admin.from("bookings").select("id").eq("payment_txn_id", id).maybeSingle();
    if (!used || used.id === bookingId) return t;
  }
  return null;
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "METHOD" });

  const body = await readBody(req);
  const isWebhook = Object.keys(body).some((k) => k.startsWith("pch_"));
  // deno-lint-ignore no-explicit-any
  const custom = (body.pch_customProperties ?? {}) as any;
  const ref = new URL(req.url).searchParams.get("ref") ?? (body.booking_id as string) ?? custom.booking_ref ?? "";

  // keep a minimal record of Peach notifications (no names, phones, ID numbers or addresses); capped, since the endpoint is public
  const log = async (outcome: string, bookingId: string | null) => {
    if (!isWebhook) return;
    const since = new Date(Date.now() - 10 * 60_000).toISOString();
    const { count } = await admin.from("payment_events").select("id", { count: "exact", head: true }).gte("created_at", since);
    if ((count ?? 0) >= 100) return;
    await admin.from("payment_events").insert({
    booking_id: bookingId && UUID.test(bookingId) ? bookingId : null, outcome,
    txn_id: body.pch_paymentId ? String(body.pch_paymentId) : null,
    amount: body.pch_donationTotalSum != null ? Number(body.pch_donationTotalSum) || null : null,
    // who paid is kept only when the payment could not be matched to a booking, so the admin can refund it
    payer_email: !["confirmed", "already_confirmed"].includes(outcome) && body.pch_email ? String(body.pch_email).slice(0, 200) : null,
    raw: { status: body.pch_status ?? null, paymentDate: body.pch_paymentDate ?? null },
    }).then(() => {}, () => {});
  };

  if (!UUID.test(String(ref))) return reply(400, { error: "BAD_REQUEST" });

  try {
    const { data: b } = await admin.from("bookings")
      .select("id, status, created_at, payment_expires_at, payment_checked_at, confirmation_sent_at, profiles(email)")
      .eq("id", ref).maybeSingle();
    if (!b) {
      // a webhook for a booking that no longer exists (e.g. paid after the hold ran out): surface it to the admin
      // only when Peach confirms a real payment tagged with this booking, so nobody can plant fake entries
      if (isWebhook && Deno.env.get("PEACH_API_KEY")) {
        const real = await findPayment(ref, new Date(Date.now() - 2 * 86400_000).toISOString(), "", true).catch(() => null);
        if (real) {
          body.pch_paymentId = real.transactionId; body.pch_donationTotalSum = real.amount; body.pch_email = real.email;
          await log("not_found", ref);
        }
      }
      return reply(200, { status: "not_found" });
    }
    if (b.status === "confirmed") { await log("already_confirmed", ref); return reply(200, { status: "confirmed" }); }

    const expired = new Date(b.payment_expires_at).getTime() <= Date.now();
    if (!Deno.env.get("PEACH_API_KEY")) return reply(200, { status: expired ? "expired" : "pending", configured: false });

    // at most one Peach lookup every 4 seconds per booking (whoever calls)
    const since = b.payment_checked_at ? Date.now() - new Date(b.payment_checked_at).getTime() : Infinity;
    if (since < 4000) {
      // Peach's own notification must never be dropped: wait out the gap instead
      if (!isWebhook) return reply(200, { status: expired ? "expired" : "pending" });
      await new Promise((r) => setTimeout(r, 4000 - since));
    }
    await admin.from("bookings").update({ payment_checked_at: new Date().toISOString() }).eq("id", ref);

    // deno-lint-ignore no-explicit-any
    const txn = await findPayment(ref, b.created_at, (b.profiles as any)?.email ?? "");
    if (!txn) { await log("not_verified", ref); return reply(200, { status: expired ? "expired" : "pending" }); }

    const { data: upd, error } = await admin.from("bookings").update({
      status: "confirmed", paid_at: new Date().toISOString(), payment_method: "peach",
      payment_txn_id: String(txn.transactionId), payment_amount: Number(txn.amount ?? 0) || null,
    }).eq("id", ref).eq("status", "pending_payment").select("id");
    if (error) { await log("conflict", ref); throw error; }
    if (!upd?.length) return reply(200, { status: "confirmed" });   // confirmed concurrently by the other call
    await log("confirmed", ref);

    try { await sendBookingEmail(admin, ref); } catch (e) { console.error("email failed", safeErr(e)); }
    return reply(200, { status: "confirmed" });
  } catch (e) {
    console.error("payment-verify error", safeErr(e));
    return reply(500, { error: "VERIFY_FAILED" });
  }
});
