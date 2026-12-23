"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Siren } from "lucide-react";
import { clsx } from "clsx";
import {
  checkin,
  getHeartbeat,
  getVaultStatus,
  manualTrigger,
  putHeartbeat,
  type HeartbeatConfig,
  type VaultStatus,
} from "../../lib/client";
import { Modal, Spinner, StatusChip } from "../../components/ui";
import { CheckinDeadline, StateTimeline, stateTone } from "../../components/vault-ui";
import { ReleaseBlockedNotice } from "../../components/security";
import { useToast } from "../../components/toast";
import { CHECKED_IN_EVENT, getReadiness, type Readiness } from "../../lib/api/owner";
import { ApiError } from "../../lib/api/transport";

export default function HeartbeatPage() {
  const { notify } = useToast();
  const [cfg, setCfg] = useState<HeartbeatConfig | null>(null);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [intervalDays, setIntervalDays] = useState("30");
  const [graceDays, setGraceDays] = useState("7");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [showTrigger, setShowTrigger] = useState(false);
  const [triggerError, setTriggerError] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [checkinError, setCheckinError] = useState("");
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [now, setNow] = useState(() => Date.now());

  async function refresh() {
    const [heartbeat, vaultStatus, recovery] = await Promise.all([
      getHeartbeat(), getVaultStatus(), getReadiness().catch(() => null),
    ]);
    setCfg(heartbeat);
    setStatus(vaultStatus);
    setReadiness(recovery);
  }
  useEffect(() => {
    refresh()
      .catch((e) => setErr(e instanceof Error ? e.message : "Load failed"))
      .finally(() => setLoading(false));
    const onCheckedIn = () => {
      setCheckinError("");
      refresh().catch((e) => setErr(e instanceof Error ? e.message : "Load failed"));
    };
    window.addEventListener(CHECKED_IN_EVENT, onCheckedIn);
    return () => window.removeEventListener(CHECKED_IN_EVENT, onCheckedIn);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  async function onSave() {
    try {
      await putHeartbeat({ interval_days: Number(intervalDays), grace_days: Number(graceDays) });
      await refresh();
      setEditing(false);
      notify("success", "Heartbeat schedule saved.");
    } catch (e) {
      notify("error", e instanceof ApiError && e.status === 409 ? e.message : "Save failed. Check the values.");
    }
  }

  async function onCheckin() {
    setCheckinError("");
    try {
      await checkin();
      notify("success", "Checked in — deadline extended.");
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Check-in failed. Please try again.";
      setCheckinError(detail);
    }
  }

  function closeTrigger() {
    setShowTrigger(false);
    setPassword("");
    setConfirm(false);
    setTriggerError("");
  }

  async function onTrigger() {
    setBusy(true);
    setTriggerError("");
    try {
      await manualTrigger(password, true);
      closeTrigger();
      await refresh();
      notify("success", "Vault released. Notices have been queued for accepted beneficiaries.");
    } catch(e) {
      setTriggerError((e instanceof Error && e.message) || "The vault could not be released.");
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  const state = status?.status ?? null;
  const recoveryReady = !!readiness?.initialized
    && readiness.ceremony_status === "READY"
    && readiness.quorum_assigned
    && readiness.owner_reported_drill !== null;

  if (loading) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-8" aria-busy="true" aria-label="Loading heartbeat">
        <h1 className="page-title">Heartbeat</h1>
        <div className="surface-lg mt-6 animate-pulse">
          <div className="mx-auto h-6 w-1/3 rounded-xl bg-raised" />
          <div className="mx-auto mt-3 h-10 w-2/3 rounded-xl bg-raised" />
        </div>
      </main>
    );
  }

  if (readiness?.initialized === false) {
    return <main className="mx-auto max-w-3xl px-4 py-8">
      <p className="supporting">Heartbeat</p>
      <h1 className="page-title mt-1">Set up your vault first</h1>
      <section className="surface-lg mt-6">
        <p className="supporting">Your check-in plan starts after you create your vault key and save your recovery shares. The dashboard has the first setup step.</p>
        <Link className="btn-primary mt-5" href="/home">Go to dashboard</Link>
      </section>
    </main>;
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <p className="supporting">Heartbeat</p>
      <h1 className="page-title mt-1">Your vault is {state === "grace" ? "waiting" : state === "triggered" ? "released" : "active"}</h1>
      {status?.release_hold && <p role="status" className="mt-3 text-sm text-warn">Automatic and manual releases are temporarily held by the operator. You can still check in.</p>}
      {state !== "triggered" && status?.armed === false && <p className="mt-3 text-sm text-muted">Your vault can be active before automatic release starts. Your first successful check-in arms the schedule.</p>}
      <p className="supporting mt-2">
        {cfg?.last_check_in
          ? `You last checked in ${new Date(cfg.last_check_in).toLocaleString()}.`
          : "You haven't checked in yet."}
      </p>

      {status?.armed && state !== "triggered" && readiness && !recoveryReady && <ReleaseBlockedNotice />}

      {/* Signature hero */}
      <section className="surface-hero mt-6" aria-label="Heartbeat status">
        <StatusChip tone={status?.armed === false && state === "active" ? "neutral" : stateTone(state)} pulse={state === "grace"} className="mx-auto">
          {status?.armed === false && state === "active" ? "NOT ARMED" : (state ?? "unknown").toUpperCase()}
        </StatusChip>
        {status?.armed === false && state !== "triggered" ? <>
          <p className="mt-6 text-2xl font-medium">Check-in plan not armed</p>
          <p className="supporting mt-2">Complete recovery readiness, then check in to start your schedule.</p>
        </> : state === "triggered" ? (
          <p className="supporting mt-6">Check-ins have ended.</p>
        ) : <div className="mt-6"><CheckinDeadline heartbeat={cfg} now={now} /></div>}
        {status?.armed === false && readiness && !recoveryReady ? (
          <Link className="btn-primary mt-6 min-w-44" href="/settings/security">Review recovery readiness</Link>
        ) : state !== "triggered" && (
          <button type="button" className="btn-primary mt-6 min-w-44" onClick={onCheckin}>
            <CheckCircle2 className="h-4 w-4" />
            Check in now
          </button>
        )}
      </section>

      {checkinError && (
        <section className="surface-lg mt-4 !border-danger/50" role="alert" aria-live="polite">
          <h2 className="font-semibold text-danger">Check-in could not be completed</h2>
          <p className="mt-2 text-sm leading-relaxed">{checkinError}</p>
          {checkinError.toLowerCase().includes("recovery setup") && (
            <Link className="btn-secondary mt-4" href="/settings/security">Review recovery readiness</Link>
          )}
        </section>
      )}

      {/* State machine */}
      <section className="surface-lg mt-4" aria-label="Release process">
        <StateTimeline state={state} />
        <div className="mt-5 space-y-1.5 text-center text-xs text-faint">
          <p>ACTIVE <span className="mx-1">↓</span> missed deadline</p>
          <p>GRACE <span className="mx-1">↓</span> grace expires</p>
          <p>TRIGGERED <span className="mx-1">→</span> trusted people can recover</p>
        </div>
      </section>

      {state === "grace" && (
        <div className="surface-lg mt-4 flex items-start gap-2.5 !border-warn/60" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
          <p className="text-sm leading-relaxed">
            Check-ins were missed. Check in now to return to ACTIVE, or the vault releases
            automatically when the grace period ends.
          </p>
        </div>
      )}

      {/* Schedule */}
      <section className="surface-lg mt-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Schedule</h2>
          {!editing && (
            <button type="button" className="btn-text" onClick={() => {
              setIntervalDays(String(cfg?.interval_days ?? 30));
              setGraceDays(String(cfg?.grace_days ?? 7));
              setEditing(true);
            }}>
              Edit schedule
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {!editing ? (
          <dl className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-raised/60 p-4">
              <dt className="text-xs text-faint">Check-in every</dt>
              <dd className="mt-1 text-xl font-semibold">{cfg?.interval_days ?? "…"} days</dd>
            </div>
            <div className="rounded-xl bg-raised/60 p-4">
              <dt className="text-xs text-faint">Grace period</dt>
              <dd className="mt-1 text-xl font-semibold">{cfg?.grace_days ?? "…"} days</dd>
            </div>
          </dl>
        ) : (
          <div className="mt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="interval">Check-in every (days)</label>
                <input id="interval" className="input" inputMode="numeric" value={intervalDays} onChange={(e) => setIntervalDays(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="grace">Grace period (days)</label>
                <input id="grace" className="input" inputMode="numeric" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button type="button" className="btn-primary text-sm" onClick={onSave}>
                Save schedule
              </button>
              <button type="button" className="btn-ghost text-sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Danger zone */}
      <section className="surface-lg mt-4 !border-danger/50">
        <h2 className="flex items-center gap-2 font-semibold text-danger">
          <Siren className="h-4 w-4" />
          Release vault now
        </h2>
        <p className="supporting mt-1">
          Gives your trusted people access right away. This is permanent and cannot be undone.
        </p>
        <button
          type="button"
          className="btn-danger mt-3 text-sm"
          disabled={state === "triggered"}
          onClick={() => setShowTrigger(true)}
        >
          Trigger vault…
        </button>
      </section>

      {err && <p role="alert" className="mt-4 text-sm text-danger">{err}</p>}

      {showTrigger && (
        <Modal title="Trigger vault release?" onClose={closeTrigger}>
          <p className="mb-4 text-sm leading-relaxed text-muted">
            <strong className="text-text">This cannot be undone.</strong> Your trusted people get access and are
            emailed. After that you cannot check in, or add or change messages. Enter your login password to confirm.
          </p>
          <label className="label" htmlFor="trigger-pass">Login password</label>
          <input
            id="trigger-pass"
            type="password"
            className="input"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className={clsx("h-4 w-4 accent-[#e05c5c]")}
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />
            I understand this permanently releases access for my trusted people
          </label>
          {triggerError && <p role="alert" className="mt-3 text-sm text-danger">{triggerError}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost text-sm" onClick={closeTrigger}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger text-sm"
              disabled={busy || !confirm || !password}
              onClick={onTrigger}
            >
              {busy && <Spinner />}
              Trigger now
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
