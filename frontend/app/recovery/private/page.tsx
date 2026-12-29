"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { zeroMemory } from "../../../lib/crypto";
import { checkPrivateCode, decryptPrivateLetter, parsePrivateCode, privateError } from "../../../lib/private-crypto";
import { getAccessStatus, getPrivateCodeCheck, getRecoveryMessage, listPrivateRecoveryMessages, reportPrivateCodeTested, type RecoveryMessageMeta } from "../../../lib/api/beneficiary";

export default function RecipientPrivatePage() {
  const [check, setCheck] = useState<{ vault_id: number; recipient_id: number; code_revision: number; private_code_check: string | null } | null>(null);
  const [released, setReleased] = useState(false);
  const [input, setInput] = useState("");
  const [tested, setTested] = useState(false);
  const [reportPending, setReportPending] = useState(false);
  const [messages, setMessages] = useState<RecoveryMessageMeta[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [opened, setOpened] = useState<{ title: string; text: string; version: number; savedAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const code = useRef<Uint8Array | null>(null);
  const generation = useRef(0);
  const idleDeadline = useRef(0);
  const hiddenAt = useRef(0);
  function clearCode() {
    generation.current++;
    zeroMemory(code.current); code.current = null;
    idleDeadline.current = 0;
    hiddenAt.current = 0;
    setInput(""); setTested(false); setReportPending(false); setMessages([]); setOpened(null); setBusy(false); setError("");
  }
  useEffect(() => {
    let active = true;
    Promise.all([getPrivateCodeCheck(), getAccessStatus()]).then(([record, status]) => {
      if (!active) return;
      setCheck(record); setReleased(status.vault_status === "triggered");
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; generation.current++; zeroMemory(code.current); code.current = null; };
  }, []);
  useEffect(() => {
    const expire = () => {
      if (code.current && (Date.now() >= idleDeadline.current ||
        (hiddenAt.current && Date.now() - hiddenAt.current >= 5 * 60_000))) clearCode();
    };
    const activity = () => {
      expire();
      if (code.current && !document.hidden) idleDeadline.current = Date.now() + 15 * 60_000;
    };
    const visibility = () => {
      if (document.hidden) hiddenAt.current = Date.now();
      else { expire(); hiddenAt.current = 0; }
    };
    const pagehide = () => clearCode();
    const sessionChanged = () => clearCode();
    const sessionExpired = (event: Event) => {
      if ((event as CustomEvent<string>).detail === "beneficiary") clearCode();
    };
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("legacylock-session-changed", sessionChanged);
    window.addEventListener("legacylock-session-expired", sessionExpired);
    const timer = window.setInterval(expire, 30_000);
    return () => {
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("legacylock-session-changed", sessionChanged);
      window.removeEventListener("legacylock-session-expired", sessionExpired);
      window.clearInterval(timer);
    };
  }, []);
  async function reportTest(request: number, revision = check?.code_revision) {
    if (!revision) return;
    try {
      await reportPrivateCodeTested(revision);
      if (request === generation.current) setReportPending(false);
    } catch {
      if (request === generation.current) setReportPending(true);
    }
  }
  async function testCode() {
    if (!check?.private_code_check) return;
    const request = generation.current;
    let parsed: Uint8Array | null = null;
    setBusy(true); setError(""); setTested(false);
    try {
      parsed = await parsePrivateCode(input);
      if (request !== generation.current) return;
      const latest = await getPrivateCodeCheck(); // the owner may have replaced the code meanwhile
      if (request !== generation.current) return;
      setCheck(latest);
      if (!latest.private_code_check) throw new Error("No private code is set up for you yet.");
      await checkPrivateCode(parsed, latest.vault_id, latest.recipient_id, latest.private_code_check);
      if (request !== generation.current) return;
      zeroMemory(code.current); code.current = parsed; parsed = null;
      idleDeadline.current = Date.now() + 15 * 60_000;
      hiddenAt.current = document.hidden ? Date.now() : 0;
      setInput(""); setTested(true);
      void reportTest(request, latest.code_revision);
      if (released) await load();
    } catch (e) { if (request === generation.current) setError(privateError(e, "This code does not open your letters. Check that it is the newest code the owner gave you.")); }
    finally { zeroMemory(parsed); if (request === generation.current) setBusy(false); }
  }
  async function load(beforeId?: number) {
    const request = generation.current;
    const rows = await listPrivateRecoveryMessages(beforeId);
    if (request !== generation.current) return;
    setMessages(previous => beforeId ? [...previous, ...rows.filter(m => m.crypto_version === 2)] : rows.filter(m => m.crypto_version === 2));
    setHasMore(rows.length === 50);
  }
  async function read(selected: RecoveryMessageMeta) {
    const localCode = code.current;
    if (!check || !localCode) return;
    const request = generation.current;
    setBusy(true); setError(""); setOpened(null);
    try {
      const message = await getRecoveryMessage(selected.id);
      if (request !== generation.current) return;
      if (message.id !== selected.id || message.crypto_version !== 2 || message.recipient_id !== check.recipient_id || message.vault_id !== check.vault_id ||
        !selected.private_message_id || message.private_message_id !== selected.private_message_id ||
        !selected.content_version || message.content_version !== selected.content_version ||
        !selected.code_revision || message.code_revision !== selected.code_revision) throw new Error("This letter is not for you");
      const letter = await decryptPrivateLetter(localCode, check.vault_id, check.recipient_id, selected.private_message_id, selected.content_version, message.ciphertext, message.wrapped_mek, message.crypto_metadata as { iv: string });
      if (request !== generation.current) return;
      setOpened({ title: letter.title, text: letter.text, version: message.content_version, savedAt: letter.saved_at });
    } catch (e) { if (request === generation.current) setError(privateError(e, "This letter could not be opened with your code.")); }
    finally { if (request === generation.current) setBusy(false); }
  }
  return <main className="mx-auto max-w-2xl px-4 py-8">
    <Link href="/recovery" className="btn-text">← Messages for you</Link>
    <h1 className="page-title mt-3">Your private letters</h1>
    <p className="supporting mt-2">Your personal code opens only letters addressed to you. You can test it before the vault is released.</p>
    {error && <p role="alert" className="mt-4 text-danger">{error}</p>}
    {!check ? <p className="supporting mt-5">Checking your access…</p> : !check.private_code_check ? <section className="surface-lg mt-5"><p>No private code is set up for you yet. Ask the owner to create one.</p></section> : <>
      <section className="surface-lg mt-5"><h2 className="font-semibold">Test your code</h2><p className="supporting mt-2">Enter the code the owner gave you. It stays in this browser.</p>
        {!tested ? <><input className="input mt-3 font-mono" type="password" autoComplete="off" aria-label="Private code" value={input} onChange={e => setInput(e.target.value)} /><button className="btn-primary mt-3" disabled={busy || !input} onClick={testCode}>{busy ? "Checking…" : "Test code"}</button></> :
          <><p className="mt-3 text-success" role="status">Code works. Keep it somewhere safe. This page locks after inactivity.</p>{reportPending && <p className="supporting mt-2">Your code works here, but the test report was not saved. <button className="btn-text" onClick={() => reportTest(generation.current)}>Retry report</button></p>}<button className="btn-ghost mt-3" onClick={clearCode}>Lock private letters</button></>}
      </section>
      {tested && !released && <p className="supporting mt-4">Your code is ready. Private letters appear here after release.</p>}
      {tested && released && <section className="surface-lg mt-4"><h2 className="font-semibold">Letters for you</h2>
        {messages.length === 0 ? <p className="supporting mt-3">No private letters were loaded for you.</p> : <ul className="mt-3 space-y-3">{messages.map(m => <li key={m.id} className="flex items-center justify-between"><span>Private letter #{m.id}</span><button className="btn-ghost" disabled={busy} onClick={() => read(m)}>Read</button></li>)}</ul>}
        <button className="btn-ghost mt-3" disabled={busy} onClick={() => load().catch(e => setError(e instanceof Error ? e.message : "Could not load letters"))}>Refresh letters</button>
        {hasMore && <button className="btn-ghost mt-3" disabled={busy} onClick={() => load(messages[messages.length - 1]?.id).catch(e => setError(e.message))}>Load more</button>}
      </section>}
      {opened && <section className="surface-lg mt-4"><h2 className="font-semibold">{opened.title}</h2><p className="supporting mt-2">Version {opened.version} · Saved {opened.savedAt}</p><p className="mt-3 whitespace-pre-wrap">{opened.text}</p><button className="btn-ghost mt-3" onClick={() => setOpened(null)}>Close</button></section>}
    </>}
  </main>;
}
