// Permanently deletes a client account (and, by cascade, their profile, bookings and holds).
// Only callers listed in public.admins may use it, and admin accounts can never be deleted this way.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";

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
    const { data: isAdmin } = await admin.from("admins").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!isAdmin) return reply(403, { error: "NOT_AUTHORIZED" });

    const { client_id } = await req.json().catch(() => ({}));
    if (typeof client_id !== "string" || !/^[0-9a-f-]{36}$/i.test(client_id)) return reply(400, { error: "BAD_REQUEST" });

    // only real client accounts, never an admin
    const { data: prof } = await admin.from("profiles").select("id").eq("id", client_id).maybeSingle();
    const { data: target } = await admin.from("admins").select("user_id").eq("user_id", client_id).maybeSingle();
    if (!prof || target) return reply(404, { error: "NOT_FOUND" });

    const { error } = await admin.auth.admin.deleteUser(client_id);
    if (error) throw error;
    return reply(200, { deleted: true });
  } catch (e) {
    console.error("admin-delete-client error", safeErr(e));
    return reply(500, { error: "SERVER_ERROR" });
  }
});
