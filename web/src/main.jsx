import React, { useEffect, useState, useCallback } from "react";
import { AppCtx, go } from "./ctx.jsx";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { supabase, configured } from "./lib.js";
import { Login, Register } from "./pages/Auth.jsx";
import Home from "./pages/Home.jsx";
import AdminLogin from "./admin/AdminLogin.jsx";
import Admin from "./admin/Admin.jsx";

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

function App() {
  const route = useHashRoute();
  const [session, setSession] = useState(undefined);
  const [role, setRole] = useState(null); // 'client' | 'admin' | 'none'
  const [toast, setToast] = useState(null);

  const notify = useCallback((msg) => {
    setToast(msg);
    clearTimeout(window.__t);
    window.__t = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setRole(session === null ? "none" : null); return; }
    let alive = true;
    (async () => {
      const { data: isAdmin } = await supabase.rpc("is_admin");
      if (!alive) return;
      if (isAdmin) return setRole("admin");
      const { data: prof } = await supabase.from("profiles").select("id").eq("id", session.user.id).maybeSingle();
      if (alive) setRole(prof ? "client" : "none");
    })();
    return () => { alive = false; };
  }, [session?.user?.id]);

  if (!configured) {
    return <div className="center-load"><div className="card">חסרות הגדרות חיבור (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).</div></div>;
  }
  if (session === undefined || (session && role === null)) {
    return <div className="center-load"><span className="spinner" /></div>;
  }

  const isAdminRoute = route.startsWith("/admin");
  let page;
  if (isAdminRoute) {
    page = role === "admin" ? <Admin /> : <AdminLogin wrongRole={session && role !== "admin"} />;
  } else if (role === "client") {
    page = <Home />;
  } else if (role === "admin") {
    page = <Admin />;
  } else {
    page = route === "/register" ? <Register /> : <Login />;
  }

  return (
    <AppCtx.Provider value={{ session, role, notify }}>
      {page}
      {toast && <div className="toast" role="status">{toast}</div>}
    </AppCtx.Provider>
  );
}

createRoot(document.getElementById("root")).render(<App />);
