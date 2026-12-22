// Client sign-up / sign-in with phone + first & last name.
// Runs with the service role on the server only. Returns a one-time token
// that the browser exchanges for a regular Supabase session.
// Registration has two calls: "register" checks the details and emails a one-time code,
// "register_verify" sends the same details with the code, and only then is the account created.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";
import { sendSignupCode } from "../_shared/email.ts";

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
const WINDOW_MIN = 15;
const MAX_FAILS_PER_PHONE = 5;
const MAX_FAILS_PER_IP = 20;
const MAX_REGISTER_PER_IP_HOUR = 6;       // each code sent counts, also "send again"
const MAX_REGISTER_PER_IP_DAY = 15;
const MAX_CODES_PER_EMAIL_HOUR = 4;       // nobody's mailbox can be flooded with codes
const MAX_REGISTER_GLOBAL_HOUR = 40;      // circuit breaker against a flood of fake accounts
const MAX_REGISTER_GLOBAL_DAY = 200;      // keeps the mailbox's daily quota free for booking confirmations
const MIN_FORM_MS = 3000;                 // humans take longer than this to fill the form
// throw-away mailbox services (not exhaustive)
const DISPOSABLE = new Set(["mailinator.com","guerrillamail.com","10minutemail.com","tempmail.com","temp-mail.org",
  "yopmail.com","trashmail.com","sharklasers.com","getnada.com","dispostable.com","maildrop.cc","throwawaymail.com",
  "fakeinbox.com","mintemail.com","mohmal.com","emailondeck.com","tempmailo.com","burnermail.io","moakt.com"]);

// the email's domain must be able to receive mail (MX or A record)
async function domainReceivesMail(domain: string): Promise<boolean> {
  const look = (t: "MX" | "A") => Promise.race([
    Deno.resolveDns(domain, t).then((r) => r.length > 0).catch(() => false),
    new Promise<boolean>((res) => setTimeout(() => res(true), 2500)),   // DNS slow: don't block real users
  ]);
  return (await look("MX")) || (await look("A"));
}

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

// Israeli numbers only: mobile 05x, landline 02/03/04/08/09, 07x (same rule as the database)
const IL = "(5\\d{8}|[23489]\\d{7}|7[2-9]\\d{7})";
function normalizePhone(p: unknown): string | null {
  const d = String(p ?? "").replace(/\D/g, "");
  if (new RegExp(`^0${IL}$`).test(d)) return "972" + d.slice(1);
  if (new RegExp(`^972${IL}$`).test(d)) return d;
  return null;
}
const cleanName = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
const sameName = (a: string, b: string) => a.localeCompare(b, "he", { sensitivity: "base" }) === 0;

// Phone numbers and IP addresses are never stored in the attempts log, only a keyed fingerprint of them.
// The key stays on the server, so the log cannot be turned back into phone numbers.
const hmacKey = crypto.subtle.importKey("raw", new TextEncoder().encode("attempts:" + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
  { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
async function fingerprint(kind: "ip" | "phone" | "email" | "code", value: string) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey, new TextEncoder().encode(kind + ":" + value));
  return kind + "#" + [...new Uint8Array(sig)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newCode(): string {
  const limit = 4_294_000_000;            // drop the uneven tail so every code is equally likely
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= limit);
  return String(n[0] % 1_000_000).padStart(6, "0");
}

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
  const ipKey = await fingerprint("ip", ip);
  const phoneKey = await fingerprint("phone", phone ?? "");

  try {
    if (action === "login") {
      if (!first || !last) return reply(400, { error: "INVALID_INPUT" });
      if (!phone) return reply(400, { error: "INVALID_PHONE" });
      if (await recentFails("login", ipKey, WINDOW_MIN) >= MAX_FAILS_PER_IP ||
          await recentFails("login", phoneKey, WINDOW_MIN) >= MAX_FAILS_PER_PHONE) {
        return reply(429, { error: "TOO_MANY_ATTEMPTS", retry_minutes: WINDOW_MIN });
      }
      const { data: prof } = await admin.from("profiles")
        .select("id, first_name, last_name").eq("phone", phone).maybeSingle();
      if (!prof || !sameName(prof.first_name, first) || !sameName(prof.last_name, last)) {
        await log("login", [ipKey, phoneKey], false);
        return reply(401, { error: "INVALID_CREDENTIALS" });
      }
      await log("login", [phoneKey], true);
      return reply(200, { token_hash: await issueToken(prof.id) });
    }

    if (action === "register" || action === "register_verify") {
      const email = String(body.email ?? "").trim().toLowerCase().slice(0, 120);
      if (!first || !last || !/^[\p{L}' .-]{2,50}$/u.test(first) || !/^[\p{L}' .-]{2,50}$/u.test(last)) {
        return reply(400, { error: "INVALID_INPUT" });
      }
      if (!phone) return reply(400, { error: "INVALID_PHONE" });
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return reply(400, { error: "INVALID_EMAIL" });
      // a code is only good for the exact details it was requested for
      const codeHash = (code: string) => fingerprint("code", JSON.stringify([first, last, phone, email, code]));

      if (action === "register") {
        // bots: hidden "website" field filled in, or the form submitted inhumanly fast
        if (String(body.website ?? "") !== "" || !(Number(body.form_ms) >= MIN_FORM_MS)) {
          await log("register", [ipKey, "bot"], false);
          return reply(400, { error: "INVALID_INPUT" });
        }
        const emailKey = await fingerprint("email", email);
        if (await recentAll("register", ipKey, 60) >= MAX_REGISTER_PER_IP_HOUR ||
            await recentAll("register", ipKey, 24 * 60) >= MAX_REGISTER_PER_IP_DAY ||
            await recentAll("register", emailKey, 60) >= MAX_CODES_PER_EMAIL_HOUR ||
            await recentAll("register", "all", 60) >= MAX_REGISTER_GLOBAL_HOUR ||
            await recentAll("register", "all", 24 * 60) >= MAX_REGISTER_GLOBAL_DAY) {
          return reply(429, { error: "TOO_MANY_ATTEMPTS", retry_minutes: 60 });
        }
        await log("register", [ipKey, emailKey, "all"], true);
        const domain = email.split("@")[1];
        if (DISPOSABLE.has(domain) || !(await domainReceivesMail(domain))) return reply(400, { error: "INVALID_EMAIL" });
      }

      const { data: dupPhone } = await admin.from("profiles").select("id").eq("phone", phone).maybeSingle();
      const { data: dupEmail } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();

      if (action === "register") {
        if (dupPhone) return reply(409, { error: "PHONE_EXISTS" });
        if (dupEmail) return reply(409, { error: "EMAIL_EXISTS" });
        await admin.from("signup_codes").delete().lt("expires_at", new Date().toISOString());   // tidy up
        const code = newCode();
        const { data: row, error: sErr } = await admin.from("signup_codes")
          .insert({ code_hash: await codeHash(code) }).select("id").single();
        if (sErr) throw sErr;
        try { await sendSignupCode(email, code); } catch (e) {
          console.error("client-auth code email", safeErr(e));
          await admin.from("signup_codes").delete().eq("id", row.id);
          return reply(502, { error: "CODE_NOT_SENT" });
        }
        return reply(200, { code_id: row.id });
      }

      // register_verify
      const code = String(body.code ?? "").replace(/\D/g, "");
      if (code.length !== 6 || !/^[0-9a-f-]{36}$/i.test(String(body.code_id ?? ""))) return reply(400, { error: "WRONG_CODE" });
      const { data: result, error: vErr } = await admin.rpc("use_signup_code", { p_id: body.code_id, p_hash: await codeHash(code) });
      if (vErr) throw vErr;
      if (result !== "ok") return reply(400, { error: result === "wrong" ? "WRONG_CODE" : "CODE_EXPIRED" });
      if (dupPhone) return reply(409, { error: "PHONE_EXISTS" });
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
    console.error("client-auth error", safeErr(e));
    return reply(500, { error: "SERVER_ERROR" });
  }
});
