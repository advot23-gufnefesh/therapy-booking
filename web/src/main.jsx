import React, { useEffect, useState, useCallback } from "react";
import { AppCtx, Logo } from "./ctx.jsx";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { supabase, configured, signOutTo } from "./lib.js";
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

  // role is tied to the user it was computed for, so a sign-out/switch never renders a stale role
  const [roleFor, setRoleFor] = useState({ uid: null, role: null });
  const uid = session?.user?.id ?? null;
  const role = session === null ? "none" : roleFor.uid === uid ? roleFor.role : null;

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    (async () => {
      const { data: isAdmin } = await supabase.rpc("is_admin");
      if (!alive) return;
      if (isAdmin) return setRoleFor({ uid, role: "admin" });
      const { data: prof } = await supabase.from("profiles").select("id").eq("id", uid).maybeSingle();
      if (alive) setRoleFor({ uid, role: prof ? "client" : "none" });
    })();
    return () => { alive = false; };
  }, [uid]);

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
    // an admin opening the client link: say so clearly instead of silently showing the admin panel
    page = (
      <div className="auth-panel" style={{ minHeight: "100vh" }}>
        <div className="auth-form card" style={{ textAlign: "center" }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}><Logo /></div>
          <h2>את/ה מחובר/ת כמנהל/ת</h2>
          <p className="lead" style={{ marginTop: 8 }}>זה הקישור של המטופלים. כדי לראות את המערכת כמטופל/ת צריך להתנתק קודם מחשבון הניהול.</p>
          <div className="grid" style={{ gap: 10 }}>
            <a className="btn btn-block" href="#/admin">למערכת הניהול</a>
            <button className="btn btn-ghost btn-block" onClick={() => signOutTo("#/")}>התנתקות וכניסה כמטופל/ת</button>
          </div>
        </div>
      </div>
    );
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
