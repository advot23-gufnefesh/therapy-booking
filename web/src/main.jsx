import React, { useEffect, useState, useCallback, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { AppCtx, SkipLink, Spinner as Busy } from "./ctx.jsx";
import "./styles.css";
import { L, usePrefs } from "./prefs.js";
import A11yMenu from "./A11yMenu.jsx";
import { supabase, configured, APP } from "./lib.js";

// Two separate sites are built from this code (see vite.config.js):
//   client → /therapy-booking/        admin → /therapy-booking/admin/
// Each keeps its own sign-in, so they never interfere with each other.
// each site only ships its own screens
const isAdmin = APP === "admin";
const Login = isAdmin ? null : lazy(() => import("./pages/Auth.jsx").then((m) => ({ default: m.Login })));
const Register = isAdmin ? null : lazy(() => import("./pages/Auth.jsx").then((m) => ({ default: m.Register })));
const Home = isAdmin ? null : lazy(() => import("./pages/Home.jsx"));
const AdminLogin = isAdmin ? lazy(() => import("./admin/AdminLogin.jsx")) : null;
const Admin = isAdmin ? lazy(() => import("./admin/Admin.jsx")) : null;

// old links of the form ".../#/admin" now go to the admin site
if (APP === "client" && window.location.hash.startsWith("#/admin")) {
  window.location.replace(window.location.pathname.replace(/\/?$/, "/") + "admin/");
}
// after paying, Peach may load our return page inside its frame: show it as the whole page instead
if (APP === "client" && window.top !== window.self && window.location.hash.startsWith("#/paid/")) {
  try { window.top.location.href = window.location.href; } catch {}
}
if (APP === "admin") document.title = "אדוות - ניהול תורים";

function useHashRoute() {
  const get = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const on = () => setRoute(get());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

const Spinner = () => <div className="center-load"><Busy /></div>;

function App() {
  usePrefs();   // re-render everything when the language or an accessibility choice changes
  const route = useHashRoute();
  const [session, setSession] = useState(undefined);
  const [toast, setToast] = useState(null);

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(window.__t);
    window.__t = setTimeout(() => setToast(null), 7000);
  }, []);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // ok = this signed-in user belongs on this site (an admin on the admin site, a client on the client site)
  const [check, setCheck] = useState({ uid: null, ok: null });
  const uid = session?.user?.id ?? null;
  const ok = session === null ? false : check.uid === uid ? check.ok : null;

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    (async () => {
      let res;
      if (APP === "admin") res = (await supabase.rpc("is_admin")).data === true;
      else res = Boolean((await supabase.from("profiles").select("id").eq("id", uid).maybeSingle()).data);
      if (alive) setCheck({ uid, ok: res });
    })();
    return () => { alive = false; };
  }, [uid]);

  if (!configured) {
    return <div className="center-load"><div className="card">{L("חסרות הגדרות חיבור", "Missing connection settings")} (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).</div></div>;
  }
  if (session === undefined || (session && ok === null)) return <Spinner />;

  let page;
  if (APP === "admin") page = ok ? <Admin /> : <AdminLogin wrongRole={Boolean(session)} />;
  else if (ok) page = <Home />;
  else page = route === "/register" ? <Register /> : <Login />;

  return (
    <AppCtx.Provider value={{ session, notify }}>
      <SkipLink />
      <A11yMenu />
      <Suspense fallback={<Spinner />}>{page}</Suspense>
      <div role="status">{toast && <div className="toast">{toast}</div>}</div>
    </AppCtx.Provider>
  );
}

createRoot(document.getElementById("root")).render(<App />);
