// Client sign-in with email + password, registration, and choosing a password with an emailed code.
// Runs with the service role on the server only. Signing in happens here, not in the browser, so failed attempts are
// counted, and the session is recorded as the client's only active one: the database ignores any other session.
//   login            email + password
//   register         checks the details and emails a one-time code
//   register_verify  same details + password + code: only now the account is created
//   reset            emails a code (also for clients who registered before passwords existed)
//   reset_verify     code + new password
// No answer tells whether an email address or phone number is registered.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { safeErr } from "../_shared/log.ts";
import { sendCode, sendAlreadyRegistered } from "../_shared/email.ts";

const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
const WINDOW_MIN = 15;
const MAX_FAILS_PER_EMAIL = 5;
const MAX_FAILS_PER_IP = 20;
const MAX_REGISTER_PER_IP_HOUR = 6;       // each code sent counts, also "send again"
const MAX_REGISTER_PER_IP_DAY = 15;
const MAX_CODES_PER_EMAIL_HOUR = 4;       // nobody's mailbox can be flooded with codes
const MAX_REGISTER_GLOBAL_HOUR = 40;      // circuit breaker against a flood of fake accounts or code requests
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

// Phone numbers and IP addresses are never stored in the attempts log, only a keyed fingerprint of them.
// The key stays on the server, so the log cannot be turned back into phone numbers.
const hmacKey = crypto.subtle.importKey("raw", new TextEncoder().encode("attempts:" + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!),
  { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
async function fingerprint(kind: "ip" | "email" | "code", value: string) {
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

const isEmail = (e: string) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e);
const goodPassword = (p: string) => p.length >= 8 && new TextEncoder().encode(p).length <= 72;   // 72 bytes: the limit of the hash
const isCodeId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v ?? ""));

/** Checks the password and opens the session. null = wrong email or password, or not a client. */
async function openSession(email: string, password: string) {
  const visitor = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await visitor.auth.signInWithPassword({ email, password });
  if (error?.status === 429) throw new Error("BUSY");
  if (error && (error.status ?? 500) >= 500) throw error;
  if (error || !data?.session) return null;
  const claims = JSON.parse(atob(data.session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  const { data: prof, error: pErr } = await admin.from("profiles")
    .update({ current_session: claims.session_id, last_seen_at: new Date().toISOString() })
    .eq("id", data.user.id).select("id").maybeSingle();
  if (pErr) throw pErr;
  if (!prof) { await visitor.auth.signOut({ scope: "local" }).catch(() => {}); return null; }   // an admin, not a client
  return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
}

/** Too many emailed codes lately? Registration and password codes share the limits (one mailbox sends both). */
async function codesBlocked(ipKey: string, emailKey: string) {
  return await recentAll("register", ipKey, 60) >= MAX_REGISTER_PER_IP_HOUR ||
    await recentAll("register", ipKey, 24 * 60) >= MAX_REGISTER_PER_IP_DAY ||
    await recentAll("register", emailKey, 60) >= MAX_CODES_PER_EMAIL_HOUR ||
    await recentAll("register", "all", 60) >= MAX_REGISTER_GLOBAL_HOUR ||
    await recentAll("register", "all", 24 * 60) >= MAX_REGISTER_GLOBAL_DAY;
}

/** Stores a code's fingerprint. Without a code it stores a decoy that nothing can match, so the answer looks the same. */
async function newCodeRow(hash?: string) {
  await admin.from("signup_codes").delete().lt("expires_at", new Date().toISOString());   // tidy up
  const { data, error } = await admin.from("signup_codes")
    .insert({ code_hash: hash ?? "decoy#" + crypto.randomUUID() }).select("id").single();
  if (error) throw error;
  return data.id as string;
}
async function useCode(id: unknown, hash: string): Promise<string> {
  const { data, error } = await admin.rpc("use_signup_code", { p_id: id, p_hash: hash });
  if (error) throw error;
  return data === "ok" ? "" : data === "wrong" ? "WRONG_CODE" : "CODE_EXPIRED";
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
  const email = String(body.email ?? "").trim().toLowerCase().slice(0, 120);
  const password = String(body.password ?? "");
  const code = String(body.code ?? "").replace(/\D/g, "");
  const ipKey = await fingerprint("ip", ip);
  const emailKey = await fingerprint("email", email);
  const tooMany = (minutes: number) => reply(429, { error: "TOO_MANY_ATTEMPTS", retry_minutes: minutes });

  try {
    if (action === "login") {
      if (!isEmail(email) || !password) return reply(400, { error: "INVALID_CREDENTIALS" });
      if (await recentFails("login", ipKey, WINDOW_MIN) >= MAX_FAILS_PER_IP ||
          await recentFails("login", emailKey, WINDOW_MIN) >= MAX_FAILS_PER_EMAIL) return tooMany(WINDOW_MIN);
      const session = await openSession(email, password);
      if (!session) {
        await log("login", [ipKey, emailKey], false);
        return reply(401, { error: "INVALID_CREDENTIALS" });
      }
      await log("login", [emailKey], true);
      return reply(200, session);
    }

    if (action === "reset") {
      if (!isEmail(email)) return reply(400, { error: "INVALID_EMAIL" });
      if (await codesBlocked(ipKey, emailKey)) return tooMany(60);
      await log("register", [ipKey, emailKey, "all"], true);
      const { data: prof } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      const fresh = newCode();
      const id = await newCodeRow(prof ? await fingerprint("code", JSON.stringify(["reset", email, fresh])) : undefined);
      // sent after the answer: how long the answer takes must not show whether the address is registered
      // deno-lint-ignore no-explicit-any
      if (prof) (globalThis as any).EdgeRuntime.waitUntil(sendCode(email, fresh, "reset").catch((e) => console.error("client-auth reset email", safeErr(e))));
      return reply(200, { code_id: id });
    }

    if (action === "reset_verify") {
      if (!isEmail(email)) return reply(400, { error: "INVALID_EMAIL" });
      if (!goodPassword(password)) return reply(400, { error: "BAD_PASSWORD" });
      if (code.length !== 6 || !isCodeId(body.code_id)) return reply(400, { error: "WRONG_CODE" });
      const problem = await useCode(body.code_id, await fingerprint("code", JSON.stringify(["reset", email, code])));
      if (problem) return reply(400, { error: problem });
      const { data: prof } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      if (!prof) return reply(400, { error: "CODE_EXPIRED" });
      const { error: uErr } = await admin.auth.admin.updateUserById(prof.id, { password });
      if (uErr) { if (uErr.code === "weak_password") return reply(400, { error: "WEAK_PASSWORD" }); throw uErr; }
      const session = await openSession(email, password);
      if (!session) throw new Error("session");
      await log("login", [emailKey], true);
      return reply(200, session);
    }

    if (action === "register" || action === "register_verify") {
      const first = cleanName(body.first_name);
      const last = cleanName(body.last_name);
      const phone = normalizePhone(body.phone);
      if (!/^[\p{L}' .-]{2,50}$/u.test(first) || !/^[\p{L}' .-]{2,50}$/u.test(last)) return reply(400, { error: "INVALID_INPUT" });
      if (!phone) return reply(400, { error: "INVALID_PHONE" });
      if (!isEmail(email)) return reply(400, { error: "INVALID_EMAIL" });
      // a code is only good for the exact details it was requested for
      const codeHash = (c: string) => fingerprint("code", JSON.stringify([first, last, phone, email, c]));

      if (action === "register") {
        // bots: hidden "website" field filled in, or the form submitted inhumanly fast
        if (String(body.website ?? "") !== "" || !(Number(body.form_ms) >= MIN_FORM_MS)) {
          await log("register", [ipKey, "bot"], false);
          return reply(400, { error: "INVALID_INPUT" });
        }
        if (await codesBlocked(ipKey, emailKey)) return tooMany(60);
        await log("register", [ipKey, emailKey, "all"], true);
        const domain = email.split("@")[1];
        if (DISPOSABLE.has(domain) || !(await domainReceivesMail(domain))) return reply(400, { error: "INVALID_EMAIL" });

        // an address that is already registered gets the same answer here, and an email that says so
        const { data: known } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
        const fresh = newCode();
        const id = await newCodeRow(known ? undefined : await codeHash(fresh));
        try { await (known ? sendAlreadyRegistered(email) : sendCode(email, fresh, "register")); } catch (e) {
          console.error("client-auth code email", safeErr(e));
          await admin.from("signup_codes").delete().eq("id", id);
          return reply(502, { error: "CODE_NOT_SENT" });
        }
        return reply(200, { code_id: id });
      }

      // register_verify
      if (!goodPassword(password)) return reply(400, { error: "BAD_PASSWORD" });
      if (code.length !== 6 || !isCodeId(body.code_id)) return reply(400, { error: "WRONG_CODE" });
      const problem = await useCode(body.code_id, await codeHash(code));
      if (problem) return reply(400, { error: problem });
      // from here the caller has proved the mailbox is theirs
      const { data: dupPhone } = await admin.from("profiles").select("id").eq("phone", phone).maybeSingle();
      if (dupPhone) return reply(409, { error: "PHONE_EXISTS" });

      const { data: created, error: cErr } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { first_name: first, last_name: last },
      });
      if (cErr?.code === "weak_password") return reply(400, { error: "WEAK_PASSWORD" });
      if (cErr || !created?.user) return reply(409, { error: "EMAIL_EXISTS" });

      const { error: pErr } = await admin.from("profiles").insert({
        id: created.user.id, first_name: first, last_name: last, email, phone,
      });
      if (pErr) {
        await admin.auth.admin.deleteUser(created.user.id);
        return reply(409, { error: pErr.code === "23505" ? "PHONE_EXISTS" : "INVALID_INPUT" });
      }
      const session = await openSession(email, password);
      if (!session) throw new Error("session");
      return reply(200, session);
    }

    return reply(400, { error: "BAD_REQUEST" });
  } catch (e) {
    if ((e as Error)?.message === "BUSY") return tooMany(5);
    console.error("client-auth error", safeErr(e));
    return reply(500, { error: "SERVER_ERROR" });
  }
});
