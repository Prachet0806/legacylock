"use client";

import { clsx } from "clsx";
import { nextDeadline, type HeartbeatConfig } from "../lib/api/owner";

export type VaultState = "active" | "grace" | "triggered";

const STATES: VaultState[] = ["active", "grace", "triggered"];
const LABELS: Record<VaultState, string> = { active: "Active", grace: "Grace", release: "Release" } as unknown as Record<VaultState, string>;

export function stateTone(s: VaultState | string | null): "success" | "warn" | "danger" | "neutral" {
  if (s === "triggered") return "danger";
  if (s === "grace") return "warn";
  if (s === "active") return "success";
  return "neutral";
}

export function StateTimeline({ state }: { state: VaultState | string | null }) {
  const idx = state ? STATES.indexOf(state as VaultState) : -1;
  const labels = ["Active", "Grace", "Release"];
  return (
    <ol className="flex items-center" aria-label="Vault release timeline">
      {STATES.map((s, i) => (
        <li key={s} className="flex flex-1 items-center last:flex-none">
          <div className="flex flex-col items-center gap-1.5">
            <span
              className={clsx(
                "flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-colors",
                i < idx && "bg-success text-[rgb(var(--status-ink))]",
                i === idx && s === "active" && "bg-success text-[rgb(var(--status-ink))]",
                i === idx && s === "grace" && "bg-warn text-[rgb(var(--status-ink))]",
                i === idx && s === "triggered" && "bg-danger text-[rgb(var(--status-ink))]",
                (i > idx || idx === -1) && "border border-border bg-raised text-muted",
              )}
              aria-current={i === idx ? "step" : undefined}
            >
              {i + 1}
            </span>
            <span className={clsx("text-xs", i === idx ? "font-medium text-text" : "text-faint")}>{labels[i]}</span>
          </div>
          {i < STATES.length - 1 && (
            <div className={clsx("mx-3 h-0.5 flex-1 rounded-full", i < idx ? "bg-success" : "bg-border")} aria-hidden="true" />
          )}
        </li>
      ))}
    </ol>
  );
}

function dayAndMonth(date: Date, now: number): string {
  const year = date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "long", year });
}

function timeLeft(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return "less than an hour";
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.round(hours / 24)} days`;
}

/** The next check-in date or, once that is missed, the date the vault releases. */
export function CheckinDeadline({ heartbeat, now }: { heartbeat: HeartbeatConfig | null; now: number }) {
  const release = heartbeat?.release_at ?? null;
  const target = release ?? nextDeadline(heartbeat);
  if (!target) return <p className="supporting">You have not checked in yet.</p>;
  const date = new Date(target);
  const left = date.getTime() - now;
  const day = dayAndMonth(date, now);
  const time = date.toLocaleTimeString(undefined, { timeStyle: "short" });
  const [title, detail] = release
    ? left <= 0
      ? ["Your vault is due for release", "The release time has passed. Check in now if you still can."]
      : [`Your vault releases on ${day}`, `You missed a check-in. Your trusted people get access at ${time} that day, in ${timeLeft(left)}, unless you check in first.`]
    : left <= 0
      ? ["Your check-in is overdue", `It was due on ${day} at ${time}. Check in now.`]
      : [`Check in by ${day}`, `You have ${timeLeft(left)} left.`];
  return (
    <div>
      <p className="text-2xl font-medium tracking-tight text-balance sm:text-3xl">{title}</p>
      <p className={clsx("supporting mt-2 max-w-md", (release || left <= 0) && "!text-danger")}>{detail}</p>
    </div>
  );
}

export function RecoveryReadiness({ assigned, threshold, total }: { assigned: number; threshold: number; total: number }) {
  const ready = assigned >= threshold;
  const pct = Math.min(100, (assigned / Math.max(1, total)) * 100);
  const dots = Array.from({ length: total }, (_, i) => i < assigned);
  return (
    <div className="surface-lg">
      <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">Accepted share assignments</h2>
        <span className={clsx("text-xs font-medium", ready ? "text-success" : "text-warn")}>
            {ready ? "Quorum assigned" : "Quorum incomplete"}
        </span>
      </div>
      <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
        {dots.map((filled, i) => (
          <span key={i} className={clsx("h-2.5 w-2.5 rounded-full", filled ? "bg-success" : "bg-raised")} />
        ))}
      </div>
      <p className="mt-3 text-sm text-muted">
          {assigned} of {total} current shares assigned to accepted recipients · {threshold} required
      </p>
      <progress className={clsx("progress-track mt-2", ready ? "progress-success" : "progress-warn")} value={pct} max={100} aria-label="Accepted share assignments" />
      {!ready && (
        <p className="mt-3 text-sm text-warn">
            Enroll and assign {threshold - assigned} more {threshold - assigned === 1 ? "trusted person" : "trusted people"}. Assignment metadata does not prove share possession.
        </p>
      )}
    </div>
  );
}

export { LABELS };
