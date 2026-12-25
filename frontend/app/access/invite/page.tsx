"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getInvitation, type InvitationInfo } from "../../../lib/api/beneficiary";
import { publicFetch, sessionChanged } from "../../../lib/api/transport";

export default function Invitation() {
  const [token, setToken] = useState("");
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [credentialReady, setCredentialReady] = useState(false);

  useEffect(() => {
    const read = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token");
      if (value) { setToken(value); setDone(false); setError(""); }
      window.history.replaceState(null, "", window.location.pathname);
    };
    read();
    window.addEventListener("hashchange", read);
    setCredentialReady(true);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setInfo(null);
    // This only looks the invitation up. If it fails, accepting still gives the real reason.
    getInvitation(token).then((value) => { if (!cancelled) setInfo(value); }).catch(() => {});
    return () => { cancelled = true; };
  }, [token]);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      sessionChanged();
      await publicFetch("/access/invitation/accept", { method: "POST", body: JSON.stringify({ token }) });
      sessionChanged();
      setToken("");
      setDone(true);
    } catch (e) {
      setError((e instanceof Error && e.message) || "The invitation could not be accepted.");
    } finally { setBusy(false); }
  }

  const owner = info?.owner_email;
  const expired = info?.is_expired || info?.invitation_status === "expired";
  return (
    <main data-credential-ready={credentialReady} className="mx-auto max-w-md px-4 py-10">
      <h1 className="page-title">{done ? "Invitation accepted" : "You have been invited"}</h1>
      {done ? (
        <div className="surface-lg mt-5" role="status">
          <h2 className="font-semibold">You&apos;re all set</h2>
          <p className="supporting mt-2">There is nothing more to do now. If {owner ?? "the owner"}&apos;s vault is released to you, we will email you.</p>
          <p className="supporting mt-3">{owner ?? "The owner"} will give you a recovery share. Keep it somewhere safe, where you can find it years from now.</p>
          <Link className="btn-primary mt-5" href="/recovery">Continue</Link>
        </div>
      ) : (
        <div className="surface-lg mt-5">
          {owner
            ? <p className="text-base leading-7"><strong className="break-words">{owner}</strong> added you as a trusted person in LegacyLock.</p>
            : <p className="text-base leading-7">Someone added you as a trusted person in LegacyLock.</p>}
          <p className="supporting mt-3">LegacyLock keeps their private messages. If they stop checking in, it opens those messages to the people they chose. You cannot see anything before then.</p>
          {expired ? (
            <p role="alert" className="mt-4 text-sm text-danger">This invitation has expired. Ask {owner ?? "the person who invited you"} to send a new one.</p>
          ) : <>
            <p className="supporting mt-3">Not sure this is real? Ask {owner ?? "them"} directly before you accept.</p>
            {!token && <p className="mt-4 text-sm">Open the link in your invitation email to accept it. Already accepted? <Link className="underline" href="/access/login">Sign in here</Link>.</p>}
            <button type="button" className="btn-primary mt-5 w-full" disabled={!token || busy} onClick={accept}>{busy ? "Accepting…" : "Accept invitation"}</button>
          </>}
          {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
        </div>
      )}
    </main>
  );
}
