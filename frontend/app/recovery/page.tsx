"use client";

// Beneficiary recovery ceremony: gate -> shares -> pick message -> decrypt.
// Reconstruction and decryption happen in this tab. The server never sees
// shares (not even hashes): brute-force protection is strict rate limiting
// plus the client-side failed-attempt lockout below.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, FileText, Vault as VaultIcon } from "lucide-react";
import { assertEpoch, bindVault, currentEpoch, decrypt, isUnlocked, lockVault, recover, subscribe } from "../../lib/crypto-session";
import { parseShare } from "../../lib/shamir";
import {
  categoryLabel,
  getAccessStatus,
  getRecoveryMessage,
  ivOf,
  listRecoveryMessages,
  type RecoveryMessageMeta,
} from "../../lib/client";
import { EmptyState, Spinner, Stepper } from "../../components/ui";
import { MessageText } from "../../components/message-text";

const MAX_LOCAL_FAILURES = 5;
const LOCAL_LOCKOUT_MS = 15 * 60 * 1000;

export default function RecoveryPage() {
  const [step, setStep] = useState(1);
  const [vaultStatus, setVaultStatus] = useState("");
  const [statusError, setStatusError] = useState("");
  const [owner, setOwner] = useState("the owner");
  const [shareIndex, setShareIndex] = useState<number | null>(null);
  const [threshold, setThreshold] = useState(2);
  const [total, setTotal] = useState(3);
  const [generation, setGeneration] = useState<string | null>(null);
  const [shareInputs, setShareInputs] = useState<string[]>(["", ""]);
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => subscribe(() => { setUnlocked(isUnlocked()); if (!isUnlocked()) { setOut(null); setMessages([]); setShareInputs(Array.from({length:threshold},()=>"")); setStep(1); } }), [threshold]);
  const [messages, setMessages] = useState<RecoveryMessageMeta[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [out, setOut] = useState<{ label: string; text: string } | null>(null);
  const opened = useRef<HTMLHeadingElement>(null);
  // The message opens below the list, which can be off screen on a phone.
  useEffect(() => { if (out) opened.current?.focus(); }, [out]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [failures, setFailures] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);

  useEffect(() => {
    let cancelled=false;
    const before=currentEpoch();
    (async () => {
      try {
        const s = await getAccessStatus();
        if(cancelled)return;
        assertEpoch(before);
        bindVault(`beneficiary:${s.beneficiary_id}`, s.material_revision);
        setVaultStatus(s.vault_status);
        if (s.owner_email) setOwner(s.owner_email);
        setShareIndex(s.share_index);
        const k = s.recovery_threshold ?? 2;
        const n = s.recovery_total ?? 3;
        setThreshold(k);
        setTotal(n);
        setGeneration((s as { recovery_generation?: string | null }).recovery_generation ?? null);
        setShareInputs(Array.from({ length: k }, () => ""));
      } catch (e) {
        if (!cancelled) setStatusError((e instanceof Error && e.message) || "Please try again.");
      }
    })();
    return () => {cancelled=true;lockVault();};
  }, []);

  async function onSharesContinue() {
    setErr("");
    setBusy(true);
    try {
      const inputs = shareInputs.map((s) => s.trim()).filter(Boolean);
      // Exact-k contract: extra input is user error, not silently dropped.
      if (inputs.length !== threshold)
        throw new Error(`Enter exactly ${threshold} shares (got ${inputs.length}).`);
      // Early generation check for a clear error before Lagrange math.
      try {
        const gens = new Set(inputs.map((s) => parseShare(s).generation).filter(Boolean));
        if (gens.size > 1)
          throw new Error("These shares are from different sets. Use shares that were given out at the same time.");
        if (generation && gens.size === 1 && !gens.has(generation))
          throw new Error("These shares are from an old set. Ask the other trusted people for the newest ones.");
      } catch (e) {
        if (e instanceof Error && /from (different sets|an old set)/.test(e.message)) throw e;
        // Legacy shares carry no generation — fall through to reconstruct.
      }
      // Reconstruct locally only — shares never leave this tab in any form.
      recover(inputs, threshold, generation ?? undefined);
      setUnlocked(true);
      // Minimize exposure: drop raw share text once the VMK is derived.
      // (Browser memory can't be securely erased, but this bounds lifetime.)
      setShareInputs(Array.from({ length: threshold }, () => ""));
      setFailures(0);
      const before=currentEpoch();
      const rows=await listRecoveryMessages();
      assertEpoch(before);
      setMessages(rows);
      setHasMore(rows.length === 50);
      setStep(3);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "These shares do not fit together. Check them for typing mistakes.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    setBusy(true);
    setErr("");
    try {
      const before = currentEpoch();
      const rows = await listRecoveryMessages(messages[messages.length - 1]?.id);
      assertEpoch(before);
      setMessages((previous) => [...previous, ...rows]);
      setHasMore(rows.length === 50);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load messages.");
    } finally { setBusy(false); }
  }

  async function onDecrypt(id: number) {
    setErr("");
    setOut(null);
    setSelectedId(id);
    if (Date.now() < lockedUntil) {
      setErr("Too many failed attempts — try again later.");
      return;
    }
    setBusy(true);
    try {
      if (!unlocked) throw new Error("Enter your shares first.");
      const before = currentEpoch();
      const m = await getRecoveryMessage(id);
      const text = await decrypt(
        { v: m.crypto_version, algo: "AES-256-GCM", kdf: null, iv_b64: ivOf(m.crypto_metadata), wrapped_mek_b64: m.wrapped_mek, ciphertext_b64: m.ciphertext },
      );
      assertEpoch(before);
      setFailures(0);
      setOut({ label: m.label, text });
    } catch (e) {
      const n = failures + 1;
      setFailures(n);
      if (n >= MAX_LOCAL_FAILURES) setLockedUntil(Date.now() + LOCAL_LOCKOUT_MS);
      setErr((e instanceof Error && e.message) || "This message could not be opened. The shares may not match this vault.");
    } finally {
      setBusy(false);
    }
  }

  const released = vaultStatus === "triggered";
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex flex-col items-center text-center">
        <VaultIcon className="h-7 w-7 text-accent" />
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Messages for you</h1>
        <Link href="/recovery/private" className="btn-secondary mt-4">Test your private code or read your letters →</Link>
      </div>
      {released && (
        <div className="my-6 flex justify-center">
          <Stepper steps={["Start", "Shares", "Read"]} current={step} />
        </div>
      )}

      {step === 1 && (
        <div className="surface-lg mt-6 flex flex-col items-center gap-3 py-10 text-center" aria-live="polite">
          {statusError ? <>
            <h2 className="text-lg font-semibold">We could not check the vault</h2>
            <p className="supporting">{statusError}</p>
            <button type="button" className="btn-secondary mt-2" onClick={() => window.location.reload()}>Try again</button>
            <Link className="btn-text underline" href="/access/login">Get a new sign-in link</Link>
          </> : !vaultStatus ? (
            <p className="flex items-center gap-2 text-sm text-muted"><Spinner />Checking the vault…</p>
          ) : released ? <>
            <h2 className="max-w-full break-words text-lg font-semibold">The vault of {owner} is open to you</h2>
            <p className="max-w-sm text-base leading-7">
              {threshold === 1
                ? "You need one recovery share to read shared messages."
                : `You need ${threshold} of the ${total} recovery shares to read shared messages. Different people hold them, so you may need to contact the others first.`}
            </p>
            <button type="button" className="btn-primary mt-2 min-w-44" onClick={() => setStep(2)}>
              Continue
              <ArrowRight className="h-4 w-4" />
            </button>
          </> : <>
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-success/15">
              <CheckCircle2 className="h-6 w-6 text-success" />
            </span>
            <h2 className="text-lg font-semibold">You&apos;re all set</h2>
            <p className="max-w-sm break-words text-base leading-7">
              {vaultStatus === "grace"
                ? `${owner} has missed a check-in. You may want to contact them. If they do not check in, their vault will be released and we will email you.`
                : `${owner} added you as a trusted person. We will email you if their vault is released to you.`}
            </p>
            <p className="supporting max-w-sm">
              {shareIndex ? `You hold recovery share ${shareIndex} of ${total}. ` : ""}Keep any recovery share you were given somewhere safe. There is nothing else to do now.
            </p>
          </>}
        </div>
      )}

      {step === 2 && (
        <div className="surface-lg flex flex-col gap-3">
          <h2 className="font-semibold">Enter the recovery shares</h2>
          <p className="supporting">
            Enter {threshold} of {total} shares, each exactly as it was given out. Spaces do not matter. Shares stay in this
            browser and are never sent to LegacyLock.
          </p>
          {shareInputs.map((val, i) => (
            <div key={i}>
              <label className="label" htmlFor={`share-${i}`}>Share {i + 1}</label>
              <textarea
                id={`share-${i}`}
                className="input font-mono"
                rows={3}
                placeholder="Starts with LLS1-"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={val}
                onChange={(e) =>
                  setShareInputs((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))
                }
              />
            </div>
          ))}
          {err && <p role="alert" className="text-sm text-danger">{err}</p>}
          <div className="flex justify-between">
            <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => setStep(1)}>
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
            <button
              type="button"
              className="btn-primary text-sm"
              disabled={busy || shareInputs.filter((s) => s.trim()).length < threshold}
              onClick={onSharesContinue}
            >
              {busy && <Spinner />}
              Open the messages
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col gap-4">
          <div className="surface-lg flex flex-col gap-3">
            <h2 className="break-words font-semibold">From {owner}</h2>
            {messages.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-6 w-6" />}
                title="There are no messages"
                hint="The shares are correct, but no messages were saved in this vault."
              />
            ) : (
              <ul className="overflow-hidden rounded-xl border border-border">
                {messages.map((m) => {
                  // Someone who first signs in after release sees no titles, so the date tells messages apart.
                  const saved = new Date(m.created_at).toLocaleDateString(undefined, { dateStyle: "medium" });
                  return <li key={m.id} className="row-item !bg-transparent">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-base font-medium">{m.label}</p>
                      <p className="text-xs text-muted">{m.category && `${categoryLabel(m.category)} · `}{saved}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost shrink-0 text-sm"
                      aria-label={`Read ${m.label}, ${saved}`}
                      disabled={busy}
                      onClick={() => onDecrypt(m.id)}
                    >
                      {busy && selectedId === m.id ? <Spinner /> : <BookOpen className="h-4 w-4" />}
                      Read
                    </button>
                  </li>;
                })}
              </ul>
            )}
            {hasMore && <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={loadMore}>Load more messages</button>}
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
          </div>
          {out && (
            <section className="surface-lg" aria-labelledby="opened-message">
              <h2 id="opened-message" ref={opened} tabIndex={-1} className="mb-3 scroll-mt-20 break-words text-lg font-semibold outline-hidden">{out.label}</h2>
              <MessageText title={out.label} text={out.text} />
            </section>
          )}
          <button
            type="button"
            className="btn-text self-start underline"
            disabled={busy}
            onClick={() => {
              lockVault();
              setUnlocked(false);
              setOut(null);
              setStep(2);
            }}
          >
            Enter different shares
          </button>
        </div>
      )}
    </main>
  );
}
