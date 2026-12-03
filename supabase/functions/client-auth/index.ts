// Client sign-up / sign-in with phone + first & last name.
// Runs with the service role on the server only. Returns a one-time token
// that the browser exchanges for a regular Supabase session.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
const WINDOW_MIN = 15;
const MAX_FAILS_PER_PHONE = 5;
const MAX_FAILS_PER_IP = 20;
const MAX_REGISTER_PER_IP_HOUR = 5;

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

function normalizePhone(p: unknown): string | null {
  const d = String(p ?? "").replace(/\D/g, "");
  if (/^0\d{8,9}$/.test(d)) return "972" + d.slice(1);
  if (/^972\d{8,9}$/.test(d)) return d;
  return null;
}
const cleanName = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
const sameName = (a: string, b: string) => a.localeCompare(b, "he", { sensitivity: "base" }) === 0;

async function recentFails(kind: string, key: string, minutes: number) {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const { count } = await admin.from("auth_attempts").select("id", { count: "exact", head: true })
    .eq("kind", kind).eq("key", key).eq("success", false).gte("created_at", since);
  return count ?? 0;
}
async function recentAll(kind: string, key: string, minutes: number) {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const { count } = await admin.from("auth_attempts").select("id", { count: "exact", head: true })
    .eq("kind", kind).eq("key", key).gte("created_at", since);
  return count ?? 0;
}
async function log(kind: string, keys: string[], success: boolean) {
  await admin.from("auth_attempts").insert(keys.map((key) => ({ kind, key, success })));
}

// Always resolve the login email from the auth user itself (by id), never from editable profile data.
async function issueToken(userId: string) {
  const { data: u, error: uErr } = await admin.auth.admin.getUserById(userId);
  if (uErr || !u?.user?.email) throw uErr ?? new Error("user");
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (error || !data?.properties?.hashed_token) throw error ?? new Error("link");
  return data.properties.hashed_token;
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "METHOD" });

  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "BAD_REQUEST" }); }

  const action = body.action;
  const first = cleanName(body.first_name);
  const last = cleanName(body.last_name);
  const phone = normalizePhone(body.phone);

  try {
    if (action === "login") {
      if (!first || !last || !phone) return reply(400, { error: "INVALID_INPUT" });
      if (await recentFails("login", "ip:" + ip, WINDOW_MIN) >= MAX_FAILS_PER_IP ||
          await recentFails("login", "phone:" + phone, WINDOW_MIN) >= MAX_FAILS_PER_PHONE) {
        return reply(429, { error: "TOO_MANY_ATTEMPTS", retry_minutes: WINDOW_MIN });
      }
      const { data: prof } = await admin.from("profiles")
        .select("id, first_name, last_name").eq("phone", phone).maybeSingle();
      if (!prof || !sameName(prof.first_name, first) || !sameName(prof.last_name, last)) {
        await log("login", ["ip:" + ip, "phone:" + phone], false);
        return reply(401, { error: "INVALID_CREDENTIALS" });
      }
      await log("login", ["phone:" + phone], true);
      return reply(200, { token_hash: await issueToken(prof.id) });
    }

    if (action === "register") {
      const email = String(body.email ?? "").trim().toLowerCase().slice(0, 120);
      if (!first || !last || !phone || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return reply(400, { error: "INVALID_INPUT" });
      }
      if (await recentAll("register", "ip:" + ip, 60) >= MAX_REGISTER_PER_IP_HOUR) {
        return reply(429, { error: "TOO_MANY_ATTEMPTS", retry_minutes: 60 });
      }
      await log("register", ["ip:" + ip], true);

      const { data: dupPhone } = await admin.from("profiles").select("id").eq("phone", phone).maybeSingle();
      if (dupPhone) return reply(409, { error: "PHONE_EXISTS" });
      const { data: dupEmail } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      if (dupEmail) return reply(409, { error: "EMAIL_EXISTS" });

      const { data: created, error: cErr } = await admin.auth.admin.createUser({
        email, email_confirm: true, user_metadata: { first_name: first, last_name: last },
      });
      if (cErr || !created?.user) return reply(409, { error: "EMAIL_EXISTS" });

      const { error: pErr } = await admin.from("profiles").insert({
        id: created.user.id, first_name: first, last_name: last, email, phone,
      });
      if (pErr) {
        await admin.auth.admin.deleteUser(created.user.id);
        return reply(409, { error: pErr.code === "23505" ? "PHONE_EXISTS" : "INVALID_INPUT" });
      }
      return reply(200, { token_hash: await issueToken(created.user.id) });
    }

    return reply(400, { error: "BAD_REQUEST" });
  } catch (e) {
    console.error("client-auth error", e);
    return reply(500, { error: "SERVER_ERROR" });
  }
});
