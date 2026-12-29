"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { checkin, getHeartbeat, getStats, getVaultStatus, type HeartbeatConfig } from "../../lib/client";
import { CHECKED_IN_EVENT, getReadiness, type Readiness } from "../../lib/api/owner";
import { rawFetch } from "../../lib/api/transport";
import { useToast } from "../../components/toast";
import { ReleaseBlockedNotice, SetupPath, type SetupStep } from "../../components/security";
import { CheckinDeadline, stateTone } from "../../components/vault-ui";
import { StatusChip } from "../../components/ui";

export default function Dashboard() {
  const { notify } = useToast();
  const [status, setStatus] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ messages: number; beneficiaries: number } | null>(null);
  const [heartbeat, setHeartbeat] = useState<HeartbeatConfig | null>(null);
  const [recovery, setRecovery] = useState<Readiness | null>(null);
  const [recoveryError, setRecoveryError] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);
  const [checkinError, setCheckinError] = useState("");
  const [schedulerState, setSchedulerState] = useState<"running" | "delayed" | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    setRecovery(null);
    setRecoveryError("");
    getStats().then((s) => {
      if (cancelled) return;
      setStatus(s.vault_status);
      setCounts({ messages: s.message_count, beneficiaries: s.beneficiary_count });
    }).catch(() => { /* logged out — landing content still renders */ });
    getHeartbeat().then((hb) => {
      if (!cancelled) setHeartbeat(hb);
    }).catch(() => { /* heartbeat may not exist yet */ });
    getReadiness().then((readiness) => {
      if (!cancelled) setRecovery(readiness);
    }).catch(() => { if (!cancelled) setRecoveryError("Could not check vault setup."); });
    return () => { cancelled = true; };
  }, [reloadVersion]);

  useEffect(() => {
    let cancelled = false;
    let supported: boolean | null = null;
    let sequence = 0;
    setSchedulerState(null);

    const refresh = () => {
      if (supported === false) return;
      const current = ++sequence;
      rawFetch("/scheduler-health", { cache: "no-store" }).then((response) => {
        if (cancelled || current !== sequence) return;
        if (response.status === 404) {
          supported = false;
          setSchedulerState(null);
          return;
        }
        supported = true;
        setSchedulerState(response.ok ? "running" : "delayed");
      }).catch(() => {
        if (!cancelled && current === sequence && supported === true) {
          setSchedulerState("delayed");
        }
      });
    };

    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [reloadVersion]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      Promise.all([getHeartbeat(), getVaultStatus()]).then(([hb, vs]) => {
        if (cancelled) return;
        setHeartbeat(hb);
        setStatus(vs.status);
        setCheckinError("");
      }).catch(() => { if (!cancelled) setReloadVersion((version) => version + 1); });
    };
    window.addEventListener(CHECKED_IN_EVENT, refresh);
    return () => { cancelled = true; window.removeEventListener(CHECKED_IN_EVENT, refresh); };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  async function onCheckin() {
    setCheckinError("");
    try {
      await checkin();
      notify("success", "Checked in — deadline extended.");
    } catch (e) {
      setCheckinError(e instanceof Error ? e.message : "Check-in failed. Please try again.");
    }
  }

  const heartbeatArmed = heartbeat?.armed ?? null;
  const lastCheckin = heartbeat?.last_check_in;
  const tone = stateTone(status);
  const heroLabel = status === "triggered" ? "RELEASED" : status === "grace" ? "GRACE PERIOD" : "ACTIVE";
  const needsVaultSetup = recovery?.initialized === false;
  const recoveryReady = !!recovery?.initialized
    && recovery.ceremony_status === "READY"
    && recovery.quorum_assigned
    && recovery.owner_reported_drill !== null;
  const needed = recovery?.threshold ?? 2;
  const steps: SetupStep[] = [
    { label: "Set up your vault", hint: "Choose a passphrase and save your recovery shares.", href: "/vault/setup", done: !!recovery?.initialized },
    { label: "Write your first message", hint: "Anything your family would need to know.", href: "/vault", done: (counts?.messages ?? 0) > 0 },
    { label: "Add the people you trust", hint: `Add at least ${needed}.`, href: "/beneficiaries", done: (counts?.beneficiaries ?? 0) >= needed },
    { label: "Give out the shares", hint: `Assign a share to each person and invite them. ${recovery?.eligible_assignments ?? 0} of ${needed} needed have accepted.`, href: "/beneficiaries", done: !!recovery?.quorum_assigned },
    { label: "Test your recovery shares", hint: `Enter ${needed} shares to check that they really open your vault.`, href: "/settings/security", done: !!recovery?.owner_reported_drill },
    { label: "Check in", hint: "Your first check-in turns automatic release on.", href: "/heartbeat", done: heartbeatArmed === true },
  ];
  const nextStep = steps.find((step) => !step.done);

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Owner overview</p>
          <h1 className="page-title mt-2 text-balance">Your vault</h1>
        </div>
        <p className="supporting max-w-sm">A clear view of your check-in plan, private messages, and recovery readiness.</p>
      </div>

      {heartbeatArmed && status !== "triggered" && recovery && !recoveryReady && <ReleaseBlockedNotice />}

      {recovery === null ? (
        <section className="surface-hero dashboard-deadline" aria-busy={!recoveryError}>
          <h2 className="text-xl font-medium">{recoveryError || "Checking vault setup…"}</h2>
          {recoveryError && <button type="button" className="btn-secondary mt-4" onClick={() => setReloadVersion((version) => version + 1)}>Try again</button>}
        </section>
      ) : needsVaultSetup ? (
        <section className="surface-hero dashboard-deadline" aria-label="Vault setup">
          <p className="eyebrow">First step</p>
          <h2 className="mt-2 text-2xl font-medium">Set up your vault</h2>
          <p className="supporting mt-3 max-w-xl">
            Choose a vault passphrase and recovery policy, then save your recovery shares. Your private messages and check-in plan start here.
          </p>
          <Link className="btn-primary mt-6" href="/vault/setup">
            Start vault setup <ArrowRight className="h-4 w-4" />
          </Link>
        </section>
      ) : <section className="surface-hero dashboard-deadline" aria-label="Vault status">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="eyebrow">Vault status</p>
            <p className="mt-2 text-xl font-medium">{status === "triggered" ? "Released to your trusted people" : status === "grace" ? "Check-in needed" : "Your vault is active"}</p>
          </div>
          <StatusChip tone={heartbeatArmed === false && status === "active" ? "neutral" : tone} pulse={status === "grace"}>
            <span aria-live="polite">{heartbeatArmed === false && status === "active" ? "not armed" : heroLabel.toLowerCase()}</span>
          </StatusChip>
        </div>
        <div className="dashboard-deadline-body">
          <div>
            {status === "triggered" ? (
              <p className="supporting">Check-ins have ended.</p>
            ) : heartbeatArmed === true ? <CheckinDeadline heartbeat={heartbeat} now={now} /> : <>
              <p className="eyebrow">Check-in plan</p>
              <p className="mt-3 text-xl font-medium">{heartbeatArmed === false ? "Not armed yet" : "Checking schedule…"}</p>
              {heartbeatArmed === false && <p className="supporting mt-2 max-w-md">The vault can be active before automatic release starts. Finish the steps below, then check in to turn it on.</p>}
            </>}
          </div>
          <div className="flex flex-col items-start gap-3 sm:items-end">
            {heartbeatArmed === false && !recoveryReady ? (
              nextStep && <Link className="btn-primary min-w-40" href={nextStep.href}>Next: {nextStep.label.toLowerCase()}</Link>
            ) : status !== "triggered" && (
              <button type="button" className="btn-primary min-w-40" onClick={onCheckin} disabled={heartbeatArmed === null}>
                <CheckCircle2 className="h-4 w-4" />
                Check in now
              </button>
            )}
            {heartbeatArmed === true && <p className="text-xs text-faint">
              Last check-in: {lastCheckin ? new Date(lastCheckin).toLocaleString() : "Not checked in yet"}
            </p>}
          </div>
        </div>
      </section>}

      {status !== "triggered" && (counts?.messages ?? 0) > 0 && recovery && recovery.eligible_assignments < recovery.threshold &&
        <p className="surface-lg mt-4 text-sm text-warn" role="status">Saved, but messages cannot be delivered yet. {recovery.eligible_assignments} of {recovery.threshold} share holders have accepted.</p>}

      {checkinError && (
        <section className="surface-lg mt-4 !border-danger/50" role="alert" aria-live="polite">
          <h2 className="font-semibold text-danger">Check-in could not be completed</h2>
          <p className="mt-2 text-sm leading-relaxed">{checkinError}</p>
          {checkinError.toLowerCase().includes("recovery setup") && (
            <Link className="btn-secondary mt-4" href="/settings/security">Review recovery readiness</Link>
          )}
        </section>
      )}

      {schedulerState && (
        <section className="surface-lg mt-4" role={schedulerState === "delayed" ? "alert" : "status"}>
          <h2 className="font-semibold">Background checks {schedulerState === "running" ? "running" : "delayed"}</h2>
          <p className="supporting mt-1 text-sm">
            {schedulerState === "running"
              ? "Your vault is checked periodically. New notifications are queued for delivery when created."
              : "Automatic checks or notification delivery may take longer than usual. Please check back later."}
          </p>
        </section>
      )}

      {/* Stat tiles */}
      <section className="dashboard-stats mt-4 grid gap-3 sm:grid-cols-3" aria-label="Vault summary">
        <Link href="/vault" className="stat-tile transition-colors hover:border-faint">
          <span className="text-3xl font-bold tabular-nums">{counts?.messages ?? "–"}</span>
          <span className="text-sm text-muted">Private notes</span>
        </Link>
        <Link href="/beneficiaries" className="stat-tile transition-colors hover:border-faint">
          <span className="text-3xl font-bold tabular-nums">{counts?.beneficiaries ?? "–"}</span>
          <span className="text-sm text-muted">Trusted people</span>
        </Link>
        <Link href="/beneficiaries" className="stat-tile transition-colors hover:border-faint">
          <span className="text-3xl font-bold tabular-nums">
            {recovery?.initialized ? `${recovery.eligible_assignments} / ${recovery.total}` : "–"}
          </span>
          <span className="text-sm text-muted">Recovery shares</span>
        </Link>
      </section>

      {recovery && counts && status !== "triggered" && (
        <section className="surface-lg mt-4" aria-labelledby="setup-path">
          <h2 id="setup-path" className="font-semibold">{nextStep ? "Get your vault ready" : "Your vault is ready"}</h2>
          <p className="supporting mt-1">
            {nextStep
              ? `${steps.filter((step) => step.done).length} of ${steps.length} steps done. Automatic release starts after the last one.`
              : "Keep checking in. If you stop, your trusted people get access after the grace period."}
          </p>
          <div className="mt-4"><SetupPath steps={steps} /></div>
        </section>
      )}
    </main>
  );
}
