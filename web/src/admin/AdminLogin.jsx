import React, { useState } from "react";
import { supabase, signOut } from "../lib.js";
import { Logo, Spinner, useTitle } from "../ctx.jsx";

export default function AdminLogin({ wrongRole }) {
  useTitle("כניסת מנהל");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true); setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: String(fd.get("email")).trim(), password: String(fd.get("password")) });
    setBusy(false);
    if (error) setError(error.status === 429 ? "יותר מדי ניסיונות. נסו שוב מאוחר יותר." : "פרטי ההתחברות שגויים.");
  };

  return (
    <main className="auth-panel" id="main" tabIndex={-1} style={{ minHeight: "100vh" }}>
      <form className="auth-form card" onSubmit={submit}>
        <div className="brand" style={{ marginBottom: 20 }}><Logo /><span className="sub">ניהול המערכת</span></div>
        <h1>כניסת מנהל</h1>
        <p className="lead">גישה למנהלי המערכת בלבד.</p>
        {wrongRole && (
          <div className="alert alert-bad">
            החשבון המחובר אינו חשבון מנהל.{" "}
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => signOut()}>התנתקות</button>
          </div>
        )}
        {error && <div className="alert alert-bad" role="alert">{error}</div>}
        <div className="field"><label htmlFor="email">אימייל</label>
          <input className="input" id="email" name="email" type="email" dir="ltr" autoComplete="username" required /></div>
        <div className="field"><label htmlFor="password">סיסמה</label>
          <input className="input" id="password" name="password" type="password" dir="ltr" autoComplete="current-password" required /></div>
        <button className="btn btn-block" disabled={busy}>{busy ? <Spinner /> : "כניסה"}</button>
      </form>
    </main>
  );
}
