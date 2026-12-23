"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff, Loader2, X } from "lucide-react";
import { clsx } from "clsx";
import { passphraseStrength } from "../lib/passphrase";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("h-4 w-4 animate-spin", className)} aria-label="Loading" />;
}

export type Tone = "success" | "warn" | "danger" | "neutral" | "brand";

const DOT: Record<Tone, string> = {
  success: "bg-success",
  warn: "bg-warn",
  danger: "bg-danger",
  neutral: "bg-faint",
  brand: "bg-accent",
};

export function StatusChip({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: React.ReactNode;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span className={clsx("chip", className)}>
      <span className={clsx("h-2 w-2 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium",
        tone === "success" && "bg-success/15 text-success",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "danger" && "bg-danger/15 text-danger",
        tone === "brand" && "bg-accent/15 text-accent",
        tone === "neutral" && "bg-raised text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg bg-raised text-faint">{icon}</div>
      <p className="font-medium">{title}</p>
      <p className="max-w-sm text-sm leading-relaxed text-muted">{hint}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A password field with a button that shows what was typed. */
export function SecretInput(props: Omit<React.ComponentProps<"input">, "type" | "className">) {
  const [show, setShow] = useState(false);
  const Icon = show ? EyeOff : Eye;
  return (
    <div className="relative">
      <input {...props} type={show ? "text" : "password"} className="input pr-11" autoCapitalize="none" spellCheck={false} />
      <button
        type="button"
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-text"
        aria-label={show ? "Hide what you typed" : "Show what you typed"}
        aria-controls={props.id}
        onClick={() => setShow((value) => !value)}
      >
        <Icon className="h-4 w-4" />
      </button>
    </div>
  );
}

export function PassphraseStrength({ value }: { value: string }) {
  if (!value) return null;
  const { label, width } = value.length < 12 ? { label: "Too short. Use at least 12 characters.", width: "w-1/12" } : passphraseStrength(value);
  return (
    <div className="mt-2">
      <div className="h-1.5 rounded-full bg-raised">
        <div className={clsx("h-1.5 rounded-full bg-accent transition-all", width)} />
      </div>
      <p className="mt-1 text-xs text-muted" aria-live="polite">{label}</p>
    </div>
  );
}

export function LoadError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className="surface-lg" role="alert">
      <h2 className="font-semibold text-danger">{title}</h2>
      <p className="supporting mt-2">Nothing has been deleted. Check your connection and try again.</p>
      <button type="button" className="btn-secondary mt-4" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost px-2.5 py-1.5 text-xs"
      title={label ?? "Copy"}
      aria-label={label ?? "Copy to clipboard"}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      <span aria-live="polite">{copied ? "Copied" : (label ?? "Copy")}</span>
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
  dismissable = true,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  /** Share-ceremony style modals pass dismissable={false} to prevent accidents. */
  dismissable?: boolean;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  // Callers pass a new onClose on every render. Reading it from a ref keeps the effect below to
  // one run per dialog; otherwise each keystroke would move the cursor to the Close button.
  const latest = useRef({ onClose, dismissable });
  useEffect(() => { latest.current = { onClose, dismissable }; });

  useEffect(() => {
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && latest.current.dismissable) latest.current.onClose();
      // Minimal focus trap: wrap Tab around focusable elements in the dialog.
      if (e.key === "Tab") {
        const root = document.activeElement?.closest('[role="dialog"]');
        if (!root) return;
        const items = [...root.querySelectorAll<HTMLElement>(
           'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        )].filter((el) => !el.hasAttribute("disabled"));
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/85 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => dismissable && onClose()}
    >
      <div
        className={clsx("card w-full !rounded-2xl", wide ? "max-w-2xl" : "max-w-md")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          <button ref={closeRef} type="button" className="btn-ghost !rounded-xl px-2 py-1" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={clsx(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-sm font-semibold text-accent",
        className,
      )}
      aria-hidden="true"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProgressBar({ value, max = 100, tone = "success", className }: { value: number; max?: number; tone?: Tone; className?: string }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <progress className={clsx("progress-track", `progress-${tone}`, className)} value={pct} max={100} />
  );
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="grid grid-cols-4 gap-1 text-xs sm:flex sm:items-center sm:gap-2 sm:text-sm" aria-label="Progress">
      {steps.map((label, i) => (
        <li key={label} className="flex min-w-0 flex-col items-center gap-1 text-center sm:flex-row sm:gap-2 sm:text-left" aria-current={current === i + 1 ? "step" : undefined}>
          <span
            className={clsx(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors",
              current > i + 1 ? "bg-success text-[rgb(var(--status-ink))]" : current === i + 1 ? "bg-[rgb(var(--gold))] text-[rgb(var(--navy))]" : "bg-raised text-muted",
            )}
          >
            {i + 1}
          </span>
          <span className={clsx("min-w-0 break-words", current === i + 1 ? "font-medium text-text" : "text-muted")}>{label}</span>
          {i < steps.length - 1 && <span className="mx-1 hidden text-faint sm:inline">—</span>}
        </li>
      ))}
    </ol>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-xl bg-raised", className)} aria-hidden="true" />;
}

export function SectionHeader({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="section-title">{title}</h2>
        {hint && <p className="supporting mt-1">{hint}</p>}
      </div>
      {action}
    </div>
  );
}
