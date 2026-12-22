"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { confirmPasswordReset, requestPasswordReset } from "../../lib/api/public";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<"" | "sent" | "changed">("");
  const [credentialReady, setCredentialReady] = useState(false);

  useEffect(() => {
    // Take the single-use token out of the address bar and history at once.
    const read = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (value) { setToken(value); setErr(""); setDone(""); }
      window.history.replaceState(null, "", "/reset-password");
    };
    read();
    window.addEventListener("hashchange", read);
    setCredentialReady(true);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (token && password !== confirm) {
      setErr("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      if (token) await confirmPasswordReset(token, password);
      else await requestPasswordReset(email.trim());
      setDone(token ? "changed" : "sent");
      setToken("");
      setPassword("");
      setConfirm("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main data-credential-ready={credentialReady} className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <h1 className="mb-2 text-2xl font-bold">Reset your login password</h1>
      <p className="mb-6 text-sm leading-relaxed text-muted">
        This changes only the password you sign in with. Your vault passphrase stays the same, and LegacyLock cannot reset it.
      </p>
      {done === "sent" && (
        <p role="status" className="text-sm text-muted">
          If the account exists, a reset link has been sent. It works for 1 hour. Wait 5 minutes before you ask for another one.
        </p>
      )}
      {done === "changed" && (
        <p role="status" className="text-sm text-success">
          Password changed. You were signed out on all devices.
        </p>
      )}
      {!done && (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {token ? (
            <>
              <div>
                <label className="label" htmlFor="password">New password</label>
                <input id="password" className="input" type="password" autoComplete="new-password" minLength={12} aria-describedby="password-hint" value={password} onChange={(e) => setPassword(e.target.value)} required />
                <p id="password-hint" className="mt-2 text-xs text-faint">Use at least 12 characters</p>
              </div>
              <div>
                <label className="label" htmlFor="confirm">Confirm new password</label>
                <input id="confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              </div>
            </>
          ) : (
            <div>
              <label className="label" htmlFor="email">Account email</label>
              <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
          )}
          {err && <p role="alert" className="text-sm text-danger">{err}</p>}
          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {token ? "Set new password" : "Email me a reset link"}
          </button>
          {token && err && (
            <button type="button" className="btn-secondary w-full" onClick={() => { setToken(""); setErr(""); }}>
              Request a new link
            </button>
          )}
        </form>
      )}
      <Link className="mt-6 text-sm text-muted underline" href="/">Back to sign in</Link>
    </main>
  );
}
