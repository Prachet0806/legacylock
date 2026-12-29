"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, Info, Lock, LockOpen, ShieldCheck } from "lucide-react";
import { clsx } from "clsx";
import { CHECKED_IN_EVENT, listBeneficiaries, type Beneficiary } from "../lib/api/owner";

export function VaultLockIndicator({ unlocked, recoveryReady = null, heartbeatActive = null, onLock }: {
  unlocked: boolean;
  recoveryReady?: boolean | null;
  heartbeatActive?: boolean | null;
  onLock?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          "chip !py-1 transition-colors hover:border-faint",
          unlocked ? "text-warn" : "text-success",
        )}
        aria-expanded={open}
        aria-label={unlocked ? "Vault unlocked — view security" : "Vault protected — view security"}
      >
        <span className={clsx("vault-dot", unlocked ? "bg-warn" : "bg-success")} />
        {unlocked ? "Vault unlocked" : "Vault protected"}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-border bg-surface p-4 shadow-vault">
            <p className="mb-3 text-sm font-semibold">Vault security</p>
            <ul className="flex flex-col gap-2 text-sm">
              <li className="flex items-center gap-2 text-muted">
                {unlocked ? <LockOpen className="h-3.5 w-3.5 text-warn" /> : <Lock className="h-3.5 w-3.5 text-success" />}
                {unlocked ? "Vault unlocked in this tab" : "Vault locked"}
              </li>
              <li className="flex items-center gap-2 text-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-success" />
                Local encryption enabled
              </li>
              <li className="flex items-center gap-2 text-muted">
                {recoveryReady ? <ShieldCheck className="h-3.5 w-3.5 text-success" /> : <Info className="h-3.5 w-3.5 text-faint" />}
                {recoveryReady === null ? "Recovery status not checked" : recoveryReady ? "Recovery checks complete (owner-reported)" : "Recovery not ready"}
              </li>
              <li className="flex items-center gap-2 text-muted">
                {heartbeatActive ? <ShieldCheck className="h-3.5 w-3.5 text-success" /> : <Info className="h-3.5 w-3.5 text-faint" />}
                {heartbeatActive === null ? "Heartbeat status not checked" : heartbeatActive ? "Heartbeat armed" : "Heartbeat not armed"}
              </li>
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-faint">
              {unlocked ? "Your vault is open in this tab. It locks when the tab closes." : "Your vault is currently protected."}
            </p>
            {unlocked && onLock && (
              <button type="button" className="btn-ghost mt-3 w-full text-xs" onClick={() => { onLock(); setOpen(false); }}>
                Lock vault now
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ReleaseBlockedNotice() {
  return (
    <section className="surface-lg mt-4 !border-danger/50" role="alert">
      <h2 className="flex items-center gap-2 font-semibold text-danger">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        Automatic release is blocked
      </h2>
      <p className="mt-2 text-sm leading-relaxed">
        Your recovery setup is incomplete, so your trusted people will not get access if you stop checking in.
        You also cannot check in until it is fixed.
      </p>
      <Link className="btn-secondary mt-4" href="/settings/security">Fix recovery setup</Link>
    </section>
  );
}

export function EncryptionNotice({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={compact ? "" : "rounded-xl bg-raised/50 px-3"}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-10 w-full items-center gap-1.5 text-xs text-muted hover:text-text"
        aria-expanded={open}
      >
        <Lock className="h-3.5 w-3.5 text-success" />
        Encrypted locally
        <Info className="h-3.5 w-3.5 text-faint" />
      </button>
      {open && (
        <div className="pb-3 text-xs leading-relaxed text-muted">
          <p className="font-medium text-text">Why is this private?</p>
          <p className="mt-1">The text of your message is encrypted in this browser before LegacyLock receives it.</p>
          <p className="mt-1">LegacyLock never receives:</p>
          <ul className="mt-1 list-disc pl-4">
            <li>the text of your messages</li>
            <li>your vault passphrase</li>
            <li>your vault key</li>
            <li>your recovery shares</li>
          </ul>
          <p className="mt-2">LegacyLock can see each message&apos;s title and category, when you saved it, and the names and emails of your trusted people.</p>
        </div>
      )}
    </div>
  );
}

export type SetupStep = { label: string; hint: string; href: string; done: boolean };

/** The whole path from an empty vault to one that can release, in order. The first open step is highlighted. */
export function SetupPath({ steps }: { steps: SetupStep[] }) {
  const next = steps.findIndex((step) => !step.done);
  return (
    <ol className="flex flex-col gap-1">
      {steps.map((step, i) => (
        <li key={step.label}>
          <Link
            href={step.href}
            aria-current={i === next ? "step" : undefined}
            className={clsx("flex min-h-12 items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-raised", i === next ? "border-accent bg-raised/60" : "border-transparent")}
          >
            <span className={clsx("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold", step.done ? "bg-success text-[rgb(var(--status-ink))]" : "border border-border text-muted")} aria-hidden="true">
              {step.done ? "✓" : i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{step.label}<span className="sr-only">{step.done ? " (done)" : " (to do)"}</span></span>
              {!step.done && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{step.hint}</span>}
            </span>
            {i === next && <span className="text-xs font-medium text-accent">Next</span>}
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function SecurityChecklist({ items }: { items: { label: string; ok: boolean }[] }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-2.5 text-sm">
          <span
            className={clsx(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
              i.ok ? "bg-success text-[rgb(var(--status-ink))]" : "bg-raised text-muted",
            )}
            aria-hidden="true"
          >
            {i.ok ? "✓" : "○"}
          </span>
          <span className={i.ok ? "text-text" : "text-muted"}>{i.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** After each check-in, ask the owner whether people with private letters can still be reached. */
export function EmailReminder() {
  const [people, setPeople] = useState<Beneficiary[]>([]);
  useEffect(() => {
    let active = true;
    const ask = () => listBeneficiaries()
      .then(rows => { if (active) setPeople(rows.filter(b => (b.private_message_count ?? 0) > 0)); })
      .catch(() => { /* asked again at the next check-in */ });
    window.addEventListener(CHECKED_IN_EVENT, ask);
    return () => { active = false; window.removeEventListener(CHECKED_IN_EVENT, ask); };
  }, []);
  if (people.length === 0) return null;
  return <div className="mx-auto mt-4 max-w-3xl px-4"><section className="surface-lg" role="status" aria-label="Check email addresses">
    <h2 className="font-semibold">Do these email addresses still work?</h2>
    <p className="supporting mt-1">After release, each person can read their private letters only if they can open email at this address.</p>
    <ul className="mt-3 space-y-1 text-sm">{people.map(b => <li key={b.id} className="break-words">{b.name}: {b.email}</li>)}</ul>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" className="btn-primary" onClick={() => setPeople([])}>Yes, they all work</button>
      <Link className="btn-ghost" href="/beneficiaries" onClick={() => setPeople([])}>Change an address</Link>
    </div>
  </section></div>;
}
