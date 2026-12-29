"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { zeroMemory } from "../../../lib/crypto";
import { assertEpoch, createOwnerKey, currentEpoch, hasOwnerKey, isUnlocked, lockVault, materialRevision, subscribe, unlockOwnerKey, withOwnerKey } from "../../../lib/crypto-session";
import { checkPrivateCode, createPrivateCode, decryptPrivateLetter, encryptPrivateLetter, escrowedCode, formatPrivateCode, lockPrivateCode, newPrivateMessageId, openEscrowedCode, parsePrivateCode, privateError, rewrapPrivateMek } from "../../../lib/private-crypto";
import { createPrivateMessage, deleteMessage, getCryptoMaterial, getMessage, getPrivateCode, getReadiness, getVaultStatus, listBeneficiaries, putOwnerKey, putPrivateCode, updatePrivateMessage, type Beneficiary, type PrivateCodeRecord } from "../../../lib/api/owner";
import { useVault } from "../../../lib/store/vault-context";

type LetterRef = PrivateCodeRecord["messages"][number];

export default function PrivateLettersPage() {
  const { unlocked } = useVault();
  const [recipients, setRecipients] = useState<Beneficiary[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [ownerReady, setOwnerReady] = useState(false);
  const [ownerExists, setOwnerExists] = useState(false);
  const [authoringEnabled, setAuthoringEnabled] = useState(false);
  const [released, setReleased] = useState(false);
  const [codeRecord, setCodeRecord] = useState<PrivateCodeRecord | null>(null);
  const [nameMismatch, setNameMismatch] = useState<string | null>(null);
  const [shownCode, setShownCode] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("personal");
  const [editing, setEditing] = useState<{ id: number; clientId: string; version: number } | null>(null);
  const [opened, setOpened] = useState<{ title: string; text: string; version: number; savedAt: string } | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const recipientLoad = useRef(0);
  // Kept until the letter is stored, so that saving again after a lost reply cannot store it twice.
  const draftId = useRef<string | null>(null);
  // After release a new name cannot be stored; this holds the old one Maya confirmed on screen.
  const acceptedName = useRef<string | null>(null);
  const letters = codeRecord ? [...codeRecord.messages].reverse() : [];

  async function load() {
    const [material, people, status] = await Promise.all([getCryptoMaterial(), listBeneficiaries(), getVaultStatus()]);
    setOwnerExists(!!material.wrapped_owner_key);
    setAuthoringEnabled(material.private_authoring_enabled);
    setOwnerReady(hasOwnerKey());
    setRecipients(people);
    setReleased(status.status === "triggered");
  }
  useEffect(() => { if (unlocked) load().catch(e => setError(e.message)); }, [unlocked]);
  useEffect(() => subscribe(() => { if (!isUnlocked()) { recipientLoad.current++; setCodeRecord(null); setShownCode(""); setOpened(null); setPassphrase(""); setOwnerReady(false); setBody(""); setSelected(null); } }), []);
  /** The name Maya sees in the list must be the name the server gives with the code. */
  function checkListedName(record: PrivateCodeRecord) {
    if (recipients.find(p => p.id === record.recipient_id)?.name !== record.recipient_name) throw new Error("This person's name does not match the list. Reload the page and check the name before you continue.");
  }
  async function loadRecipientCode(id: number): Promise<PrivateCodeRecord | null> {
    const request = recipientLoad.current;
    const record = await getPrivateCode(id);
    if (request !== recipientLoad.current) return null;
    checkListedName(record);
    let oldName: string | null = null;
    if (record.wrapped_private_code && hasOwnerKey()) {
      const opened = await withOwnerKey(owner => openEscrowedCode(owner, record.vault_id, record.recipient_id, record.wrapped_private_code!));
      try { if (opened.recipientName !== (acceptedName.current ?? record.recipient_name)) oldName = opened.recipientName; }
      finally { zeroMemory(opened.code); }
    }
    if (request !== recipientLoad.current) return null;
    setCodeRecord(record);
    setNameMismatch(oldName);
    return record;
  }
  useEffect(() => {
    recipientLoad.current++; draftId.current = null; acceptedName.current = null;
    setCodeRecord(null); setShownCode(""); setOpened(null); setEditing(null); setTitle(""); setBody(""); setAck(false);
    if (selected !== null && unlocked && ownerReady) loadRecipientCode(selected).catch(e => setError(privateError(e, "This person's stored code could not be opened.")));
  }, [selected, unlocked, ownerReady]);

  async function ownerKeyAction() {
    setBusy(true); setError(""); setNotice("");
    try {
      const before = currentEpoch();
      const mat = await getCryptoMaterial();
      if (!mat.wrapped_vmk || !mat.vmk_kdf_salt || !mat.vmk_kdf_parameters) throw new Error("Finish vault setup first");
      if (mat.wrapped_owner_key) {
        if (!mat.owner_key_kdf_salt || !mat.owner_key_kdf_parameters) throw new Error("Owner key material is incomplete");
        await unlockOwnerKey(passphrase, mat.vault_id, {
          wrapped_owner_key: mat.wrapped_owner_key, owner_key_crypto_version: 2,
          owner_key_kdf_algorithm: "PBKDF2-SHA256", owner_key_kdf_salt: mat.owner_key_kdf_salt,
          owner_key_kdf_parameters: mat.owner_key_kdf_parameters,
        });
        assertEpoch(before); setOwnerReady(true); setNotice("Owner key unlocked for this tab.");
      } else {
        if (released) throw new Error("Released vaults cannot create private keys");
        const fresh = await createOwnerKey(passphrase, mat.vault_id, {
          wrapped_vmk_b64: mat.wrapped_vmk, vmk_crypto_version: mat.vmk_crypto_version ?? 0,
          vmk_kdf_algorithm: "PBKDF2-SHA256", vmk_kdf_salt_b64: mat.vmk_kdf_salt,
          vmk_kdf_parameters: mat.vmk_kdf_parameters,
        });
        try { await putOwnerKey({ expected_revision: mat.material_revision, ...fresh.material }); }
        finally { zeroMemory(fresh.key); }
        lockVault();
        setNotice("Owner key created. Unlock the vault again to write private letters.");
        await load();
      }
    } catch (e) { setError(privateError(e, "That passphrase did not unlock your vault. Check it and try again. It is not your login password.")); }
    finally { setPassphrase(""); setBusy(false); }
  }

  async function getCode(record: PrivateCodeRecord): Promise<Uint8Array> {
    if (!record.wrapped_private_code || !record.code_revision) throw new Error("Create this recipient's private code first");
    checkListedName(record);
    return withOwnerKey(owner => escrowedCode(owner, record.vault_id, record.recipient_id, record.wrapped_private_code!, acceptedName.current ?? record.recipient_name));
  }

  async function generateCode() {
    if (!codeRecord || released) return;
    if (!authoringEnabled && !codeRecord.code_revision) { setError("Private authoring is disabled"); return; }
    try { checkListedName(codeRecord); } catch (e) { setError(privateError(e, "")); return; }
    if (codeRecord.code_revision && !window.confirm("Replace this code? Copies of old encrypted letters kept by someone else may still open with the old code. Give the new code to this person and ask them to test it.")) return;
    setBusy(true); setError(""); setNotice(""); setShownCode("");
    try {
      const record = codeRecord;
      const request = recipientLoad.current;
      const before = currentEpoch();
      const newRevision = record.code_revision + 1;
      const created = await withOwnerKey(owner => createPrivateCode(owner, record.vault_id, record.recipient_id, record.recipient_name));
      const next = await parsePrivateCode(created.text);
      const old = record.code_revision ? await getCode(record) : null;
      const rewrapped: Record<number, { content_version: number; wrapped_mek: string }> = {};
      try {
        if (old) for (const letter of record.messages) {
          rewrapped[letter.id] = { content_version: letter.content_version, wrapped_mek: await rewrapPrivateMek(old, next, record.vault_id, record.recipient_id, letter.private_message_id, letter.content_version, letter.wrapped_mek) };
        }
        assertEpoch(before);
        await putPrivateCode(record.recipient_id, { material_revision: materialRevision(), expected_code_revision: record.code_revision,
          wrapped_private_code: created.wrapped_private_code, private_code_check: created.private_code_check, rewrapped_meks: rewrapped });
        assertEpoch(before);
      } finally { zeroMemory(next); zeroMemory(old); }
      await loadRecipientCode(record.recipient_id);
      if (request !== recipientLoad.current) return;
      setShownCode(created.text);
      setNotice("Give this code only to the named recipient. Keep it separate from email and test it together.");
    } catch (e) {
      // The server may have stored the new code even though its reply was lost.
      const now = await loadRecipientCode(codeRecord.recipient_id).catch(() => null);
      if (now && now.code_revision !== codeRecord.code_revision) setNotice("The code was changed, but the reply was lost. Use Show current code, and give that code to this person.");
      else setError(privateError(e, "Could not create code"));
    }
    finally { setBusy(false); }
  }

  async function confirmNameChange() {
    if (!codeRecord || nameMismatch === null) return;
    const record = codeRecord;
    if (!window.confirm(`Confirm that ${nameMismatch} and ${record.recipient_name} are the same person? Their code stays the same${released ? "" : ", and they should test it again"}.`)) return;
    if (released) { acceptedName.current = nameMismatch; setNameMismatch(null); return; }
    setBusy(true); setError("");
    try {
      const before = currentEpoch();
      const opened = await withOwnerKey(owner => openEscrowedCode(owner, record.vault_id, record.recipient_id, record.wrapped_private_code!));
      try {
        if (opened.recipientName !== nameMismatch) throw new Error("Recipient code changed; reload");
        const locked = await withOwnerKey(owner => lockPrivateCode(owner, opened.code, record.vault_id, record.recipient_id, record.recipient_name));
        const rewrapped: Record<number, { content_version: number; wrapped_mek: string }> = {};
        for (const letter of record.messages) rewrapped[letter.id] = {
          content_version: letter.content_version,
          wrapped_mek: await rewrapPrivateMek(opened.code, opened.code, record.vault_id, record.recipient_id, letter.private_message_id, letter.content_version, letter.wrapped_mek),
        };
        assertEpoch(before);
        await putPrivateCode(record.recipient_id, { material_revision: materialRevision(), expected_code_revision: record.code_revision,
          ...locked, rewrapped_meks: rewrapped });
        await loadRecipientCode(record.recipient_id);
        setNotice("Recipient name confirmed. Ask them to test their code again.");
      } finally { zeroMemory(opened.code); }
    } catch (e) { setError(privateError(e, "Could not confirm name")); }
    finally { setBusy(false); }
  }

  async function showCode() {
    if (!codeRecord) return;
    const request = recipientLoad.current;
    setBusy(true); setError("");
    try {
      const record = await loadRecipientCode(codeRecord.recipient_id); // never show a code that was replaced
      if (!record) return;
      const code = await getCode(record);
      try {
        const formatted = await formatPrivateCode(code);
        if (request === recipientLoad.current) setShownCode(formatted);
      }
      finally { zeroMemory(code); }
    } catch (e) { setError(privateError(e, "This person's stored code could not be opened.")); }
    finally { setBusy(false); }
  }

  async function saveLetter() {
    if (!codeRecord || !title.trim() || !body.trim()) { setError("Choose a recipient, title and message."); return; }
    if (!authoringEnabled) { setError("Private authoring is disabled"); return; }
    if (!ack && !editing && letters.length === 0) { setError("Confirm that this recipient can still access their email after release."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const before = currentEpoch();
      const code = await getCode(codeRecord);
      try {
        await checkPrivateCode(code, codeRecord.vault_id, codeRecord.recipient_id, codeRecord.private_code_check!);
        const clientId = editing?.clientId ?? (draftId.current ??= newPrivateMessageId());
        const version = editing ? editing.version + 1 : 1;
        const payload = await encryptPrivateLetter(code, codeRecord.vault_id, codeRecord.recipient_id, clientId, version,
          { title: title.trim(), text: body, category, tags: [], saved_at: new Date().toISOString() });
        const opened = await decryptPrivateLetter(code, codeRecord.vault_id, codeRecord.recipient_id, clientId, version, payload.ciphertext, payload.wrapped_mek, payload.crypto_metadata);
        if (opened.title !== title.trim() || opened.text !== body) throw new Error("Private letter verification failed");
        assertEpoch(before);
        const request = { material_revision: materialRevision(), recipient_id: codeRecord.recipient_id, private_message_id: clientId,
          content_version: version, code_revision: codeRecord.code_revision, ...payload };
        if (editing) await updatePrivateMessage(editing.id, request);
        else await createPrivateMessage(request);
        draftId.current = null;
        assertEpoch(before);
        setTitle(""); setBody(""); setEditing(null); setAck(false);
        const readiness = await getReadiness().catch(() => null);
        setNotice(readiness && readiness.eligible_assignments < readiness.threshold
          ? `Saved, but it cannot be delivered yet. ${readiness.eligible_assignments} of ${readiness.threshold} share holders have accepted.`
          : "Private letter encrypted and saved.");
        await loadRecipientCode(codeRecord.recipient_id).catch(() => setError("Your letter was saved, but the list could not be refreshed. Reload the page."));
      } finally { zeroMemory(code); }
    } catch (e) {
      const id = draftId.current;
      const now = id && await loadRecipientCode(codeRecord.recipient_id).catch(() => null);
      const stored = now && now.messages.find(m => m.private_message_id === id);
      if (stored) {
        // Continue as an edit: the text on screen may have changed since that first attempt.
        draftId.current = null;
        setEditing({ id: stored.id, clientId: stored.private_message_id, version: stored.content_version });
        setNotice("This letter was already saved, but the reply was lost. Save again only if you changed the text.");
      } else setError(privateError(e, "Could not save private letter"));
    }
    finally { setBusy(false); }
  }

  async function openLetter(selectedLetter: LetterRef, edit = false) {
    if (!codeRecord) return;
    const request = recipientLoad.current;
    setBusy(true); setError("");
    try {
      const m = await getMessage(selectedLetter.id);
      if (m.id !== selectedLetter.id || m.crypto_version !== 2 || m.recipient_id !== codeRecord.recipient_id || m.vault_id !== codeRecord.vault_id ||
        m.private_message_id !== selectedLetter.private_message_id ||
        m.content_version !== selectedLetter.content_version || !m.code_revision) throw new Error("Wrong private letter");
      const code = await getCode(codeRecord);
      try {
        const letter = await decryptPrivateLetter(code, codeRecord.vault_id, codeRecord.recipient_id, m.private_message_id, m.content_version, m.ciphertext, m.wrapped_mek, m.crypto_metadata as { iv: string });
        if (request !== recipientLoad.current) return;
        if (edit) { draftId.current = null; setEditing({ id: selectedLetter.id, clientId: m.private_message_id, version: m.content_version }); setTitle(letter.title); setBody(letter.text); setCategory(letter.category); setOpened(null); }
        else setOpened({ title: letter.title, text: letter.text, version: m.content_version, savedAt: letter.saved_at });
      } finally { zeroMemory(code); }
    } catch (e) { setError(privateError(e, "This letter could not be opened.")); }
    finally { setBusy(false); }
  }

  async function removeLetter(id: number) {
    if (selected === null || !confirm("Delete this private letter permanently?")) return;
    const recipientId = selected;
    const request = recipientLoad.current;
    setBusy(true); setError("");
    try {
      await deleteMessage(id);
      if (request === recipientLoad.current) await loadRecipientCode(recipientId);
    } catch (e) { setError(privateError(e, "Delete failed")); }
    finally { setBusy(false); }
  }

  if (!unlocked) return <main className="mx-auto max-w-2xl px-4 py-8"><h1 className="page-title">Private letters</h1><p className="supporting mt-3">Unlock your vault on the Vault page first.</p><Link className="btn-primary mt-4" href="/vault">Go to Vault</Link></main>;
  return <main className="mx-auto max-w-2xl px-4 py-8">
    <Link href="/vault" className="btn-text">← Shared messages</Link>
    <h1 className="page-title mt-3">Private letters</h1>
    <p className="supporting mt-2">Each letter is for one person. Its title and text are encrypted. Their personal code is separate from the family recovery shares.</p>
    {error && <p role="alert" className="mt-4 text-danger">{error}</p>}
    {notice && <p role="status" className="mt-4 text-success">{notice}</p>}
    {!authoringEnabled && <p className="supporting mt-4">New private letters are currently disabled. Existing letters and codes remain available.</p>}
    {!ownerReady && <section className="surface-lg mt-5"><h2 className="font-semibold">{ownerExists ? "Unlock your private-letter key" : "Set up private letters"}</h2>
      <p className="supporting mt-2">Enter your vault passphrase. The private-letter key stays in this tab and is separate from the family key.</p>
      <input type="password" className="input mt-3" autoComplete="current-password" aria-label="Vault passphrase" value={passphrase} onChange={e => setPassphrase(e.target.value)} />
      <button className="btn-primary mt-3" disabled={busy || !passphrase || released && !ownerExists || !ownerExists && !authoringEnabled} onClick={ownerKeyAction}>{busy ? "Working…" : ownerExists ? "Unlock private letters" : "Create private-letter key"}</button>
    </section>}
    {ownerReady && <>
      <section className="surface-lg mt-5"><label className="label" htmlFor="recipient">Recipient</label>
        <select id="recipient" className="input" value={selected ?? ""} onChange={e => { recipientLoad.current++; setCodeRecord(null); setShownCode(""); setSelected(e.target.value ? Number(e.target.value) : null); }}><option value="">Choose a person</option>{recipients.map(person => <option key={person.id} value={person.id}>{person.name} ({person.email})</option>)}</select>
        {selected !== null && codeRecord && <div className="mt-4">
          <p className="text-sm">Code: {codeRecord.code_revision ? `version ${codeRecord.code_revision}` : "not created"}</p>
          {recipients.find(p => p.id === selected)?.invitation_status !== "accepted" && <p className="supporting mt-2">This person has not accepted an invitation. They must be able to sign in after release to read their letter.</p>}
          {nameMismatch !== null && <div className="mt-3 rounded border border-border p-3 text-sm text-warn">This code was created for {nameMismatch}, but this entry is now named {codeRecord.recipient_name}. Verify that they are the same person. <button className="btn-secondary mt-2" disabled={busy} onClick={confirmNameChange}>Confirm name change</button></div>}
          {!released && nameMismatch === null && (authoringEnabled || !!codeRecord.code_revision) && <button className="btn-secondary mt-3" disabled={busy} onClick={generateCode}>{codeRecord.code_revision ? "Replace code and rewrap letters" : "Create personal code"}</button>}
          {!!codeRecord.code_revision && nameMismatch === null && <button className="btn-ghost mt-3" disabled={busy} onClick={showCode}>Show current code</button>}
          {shownCode && <div className="mt-3"><p className="label">Give only to {codeRecord.recipient_name}</p><p className="break-all rounded bg-raised p-3 font-mono text-sm">{shownCode}</p><button className="btn-ghost mt-2" onClick={() => setShownCode("")}>Hide code</button></div>}
        </div>}
      </section>
      {selected !== null && codeRecord?.code_revision && <>
        {!released && authoringEnabled && nameMismatch === null && <section className="surface-lg mt-4"><h2 className="font-semibold">{editing ? "Edit private letter" : "Write a private letter"}</h2>
          <label className="label mt-3" htmlFor="private-title">Title</label><input id="private-title" className="input" value={title} onChange={e => setTitle(e.target.value)} />
          <label className="label mt-3" htmlFor="private-body">Letter</label><textarea id="private-body" className="input min-h-40" value={body} onChange={e => setBody(e.target.value)} />
          {!editing && letters.length === 0 && <><label className="mt-3 flex gap-2 text-sm"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />If this person loses access to this email address after I am gone, they can never read this letter, even with their code.</label><p className="supporting mt-2">Consider a second trusted entry with another long-lived address.</p></>}
          <button className="btn-primary mt-4" disabled={busy || !title.trim() || !body.trim()} onClick={saveLetter}>{busy ? "Encrypting…" : editing ? "Save changes" : "Encrypt and save"}</button>
          {editing && <button className="btn-ghost mt-4" onClick={() => { setEditing(null); setTitle(""); setBody(""); }}>Cancel edit</button>}
        </section>}
        <section className="surface-lg mt-4"><h2 className="font-semibold">Letters for {codeRecord.recipient_name}</h2>
          {letters.length === 0 ? <p className="supporting mt-2">No letters yet.</p> :
            <ul className="mt-3 space-y-2">{letters.map(m => <li key={m.id} className="flex items-center gap-2"><span className="flex-1">Private letter #{m.id}</span><button className="btn-ghost" disabled={busy} onClick={() => openLetter(m)}>Read</button>{!released && authoringEnabled && <button className="btn-ghost" disabled={busy} onClick={() => openLetter(m, true)}>Edit</button>}{!released && <button className="btn-ghost text-danger" disabled={busy} onClick={() => removeLetter(m.id)}>Delete</button>}</li>)}</ul>}
        </section>
        {opened && <section className="surface-lg mt-4"><h2 className="font-semibold">{opened.title}</h2><p className="supporting mt-2">Version {opened.version} · Saved {opened.savedAt}</p><p className="mt-3 whitespace-pre-wrap">{opened.text}</p><button className="btn-ghost mt-3" onClick={() => setOpened(null)}>Close</button></section>}
      </>}
    </>}
  </main>;
}
