import React, { useCallback, useEffect, useState, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./client.css";
import { L, usePrefs } from "../prefs.js";
import { AppCtx, SkipLink, Spinner } from "../ctx.jsx";
import { supabase, configured } from "../lib.js";
import { leave } from "./api.js";
import { Floating, LoadError } from "./ui.jsx";

// The client site. The admin site has its own entry (src/main.jsx) and styles (src/styles.css).
const screen = (name) => lazy(() => import("./Auth.jsx").then((m) => ({ default: m[name] })));
const Login = screen("Login"), Register = screen("Register"), Reset = screen("Reset");
const Home = lazy(() => import("./Home.jsx"));
const Privacy = lazy(() => import("./Privacy.jsx"));

// old links of the form ".../#/admin" go to the admin site
if (window.location.hash.startsWith("#/admin")) window.location.replace(window.location.pathname.replace(/\/?$/, "/") + "admin/");
// after paying, Peach may load our return page inside its frame: show it as the whole page instead
if (window.top !== window.self && window.location.hash.startsWith("#/paid/")) {
  try { window.top.location.href = window.location.href; } catch {}
}
// "back" from the payment page may bring this page out of the browser's memory, with old times on it
window.addEventListener("pageshow", (e) => { if (e.persisted) window.location.reload(); });

function useHashRoute() {
  const get = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const on = () => { setRoute(get()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

const Wait = () => <div className="center"><Spinner /></div>;

function App() {
  usePrefs();   // re-render everything when the language or an accessibility choice changes
  const route = useHashRoute();
  const [session, setSession] = useState(undefined);
  const [toast, setToast] = useState(null);
  const [state, setState] = useState({ uid: null, is: null });   // is: null (checking) | ok | out | error
  const [tries, setTries] = useState(0);
  const uid = session?.user?.id ?? null;

  const notify = useCallback((msg) => {
    setToast({ msg, id: Math.random() });
    clearTimeout(window.__t);
    window.__t = setTimeout(() => setToast(null), 7000);
  }, []);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    supabase.rpc("session_state", { p_active: true }).then(({ data, error }) => {
      if (!alive) return;
      if (error) return setState({ uid, is: "error" });
      if (data === "ok") return setState({ uid, is: "ok" });
      setState({ uid, is: "out" });
      leave(data === "none" ? undefined : data);
    });
    return () => { alive = false; };
  }, [uid, tries]);

  if (!configured) return <div className="center"><p>{L("חסרות הגדרות חיבור", "Missing connection settings")}</p></div>;

  const is = state.uid === uid ? state.is : null;
  let page;
  if (route === "/privacy") page = <Privacy signedIn={is === "ok"} />;
  else if (session === undefined || (session && (is === null || is === "out"))) page = <Wait />;
  else if (session && is === "error") page = <div className="center"><LoadError onRetry={() => { setState({ uid: null, is: null }); setTries(tries + 1); }}>{L("האתר לא הצליח להתחבר כרגע.", "The site could not connect just now.")}</LoadError></div>;
  else if (session) page = <Home />;
  else page = route === "/register" ? <Register /> : route === "/reset" ? <Reset key="r" /> : route === "/first" ? <Reset key="f" first /> : <Login />;

  return (
    <AppCtx.Provider value={{ session, notify }}>
      <SkipLink />
      <Suspense fallback={<Wait />}>{page}</Suspense>
      <Floating />
      <div className="toasts" role="status">{toast && <div className="toast" key={toast.id}>{toast.msg}</div>}</div>
    </AppCtx.Provider>
  );
}

createRoot(document.getElementById("root")).render(<App />);
