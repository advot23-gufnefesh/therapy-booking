import React, { useEffect, useState, useCallback, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { AppCtx, SkipLink, Spinner as Busy } from "./ctx.jsx";
import "./styles.css";
import { L, usePrefs } from "./prefs.js";
import A11yMenu from "./A11yMenu.jsx";
import { supabase, configured } from "./lib.js";

// The admin site (/therapy-booking/admin/). The client site has its own entry: src/client/main.jsx.
// Each keeps its own sign-in, so they never interfere with each other.
const AdminLogin = lazy(() => import("./admin/AdminLogin.jsx"));
const Admin = lazy(() => import("./admin/Admin.jsx"));

document.title = "אדוות - ניהול תורים";

const Spinner = () => <div className="center-load"><Busy /></div>;

function App() {
  usePrefs();   // re-render everything when the language or an accessibility choice changes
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

  // ok = this signed-in user is an admin
  const [check, setCheck] = useState({ uid: null, ok: null });
  const uid = session?.user?.id ?? null;
  const ok = session === null ? false : check.uid === uid ? check.ok : null;

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    (async () => {
      const res = (await supabase.rpc("is_admin")).data === true;
      if (alive) setCheck({ uid, ok: res });
    })();
    return () => { alive = false; };
  }, [uid]);

  if (!configured) {
    return <div className="center-load"><div className="card">{L("חסרות הגדרות חיבור", "Missing connection settings")} (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).</div></div>;
  }
  if (session === undefined || (session && ok === null)) return <Spinner />;

  const page = ok ? <Admin /> : <AdminLogin wrongRole={Boolean(session)} />;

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
