"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { publicFetch, sessionChanged } from "../../../lib/api/transport";

export default function BeneficiaryLogin() {
  const [email, setEmail] = useState("");
  const [recipientId, setRecipientId] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [credentialReady,setCredentialReady]=useState(false);
  useEffect(() => {
    const read = () => {
      const value=new URLSearchParams(window.location.hash.slice(1)).get("token");
      if(value) {setToken(value);setSignedIn(false);setMessage("");}
      window.history.replaceState(null, "", window.location.pathname);
    };
    read();
    window.addEventListener("hashchange",read);
    setCredentialReady(true);
    return ()=>window.removeEventListener("hashchange",read);
  }, []);
  async function submit() {
    setBusy(true); setMessage("");
    try {
      if (token) {
        sessionChanged();
        await publicFetch("/access/login/redeem", {method:"POST", body:JSON.stringify({token})});
        sessionChanged();
        setToken(""); setSignedIn(true); setMessage("You are signed in.");
      } else {
        const result = await publicFetch<{message:string}>("/access/login/request", {method:"POST", body:JSON.stringify({email, ...(recipientId ? {beneficiary_id: Number(recipientId)} : {})})});
        setMessage(result.message);
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Sign-in failed"); }
    finally { setBusy(false); }
  }
  const signingIn = token || signedIn;
  return <main data-credential-ready={credentialReady} className="mx-auto max-w-md px-4 py-10"><h1 className="page-title">Trusted person sign-in</h1>
    {!signingIn && <p className="supporting mt-3">Enter the email address where you were invited. We will send you a link to sign in, so you do not need a password.</p>}
    {!signedIn && <form className="surface-lg mt-6" onSubmit={(e) => {e.preventDefault(); void submit();}}>
      {!token && <><label className="label" htmlFor="beneficiary-email">Email</label><input id="beneficiary-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e)=>setEmail(e.target.value)}/><details className="mt-3 text-sm text-muted"><summary className="cursor-pointer py-2">Several people added me</summary><label className="label mt-2" htmlFor="recipient-id">Recipient ID (optional)</label><input id="recipient-id" className="input" type="number" min="1" step="1" value={recipientId} onChange={(e)=>setRecipientId(e.target.value)} /><p className="supporting mt-2">Leave this empty to get one link for each person. To get a single link, enter the recipient ID from that invitation email.</p></details></>}
      <button className="btn-primary mt-4" disabled={busy}>{busy ? "Please wait…" : token ? "Confirm sign-in" : "Email a sign-in link"}</button>
    </form>}
    {!signedIn && <p className="supporting mt-4">Do you have your own vault? <Link className="underline" href="/">Sign in as an owner</Link>.</p>}
    <p className="mt-4" role="status">{message}</p>{signedIn && <Link className="btn-primary mt-4" href="/recovery">Continue</Link>}
  </main>;
}
