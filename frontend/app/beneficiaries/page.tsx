"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Link2, Pencil, Send, UserPlus, UserX, Users } from "lucide-react";
import { clsx } from "clsx";
import {
  addBeneficiary,
  assignShare,
  deleteBeneficiary,
  getRecoveryPolicy,
  getVaultStatus,
  inviteBeneficiary,
  listBeneficiaries,
  updateBeneficiary,
  type Beneficiary,
} from "../../lib/client";
import { Avatar, CopyButton, EmptyState, LoadError, Modal, Spinner, StatusChip } from "../../components/ui";
import { RecoveryReadiness } from "../../components/vault-ui";
import { useToast } from "../../components/toast";
import { getReadiness } from "../../lib/api/owner";

function statusTone(s: string): "success" | "warn" | "neutral" {
  return s === "accepted" || s === "late_claimed" ? "success" : s === "sent" ? "warn" : "neutral";
}

function lifecycle(b: Beneficiary): { label: string; done: boolean }[] {
  return [
    { label: "Added", done: true },
    { label: "Current share assigned", done: b.assignment_current },
    { label: "Invitation sent", done: b.invitation_status === "sent" || b.invitation_status === "accepted" },
    { label: "Accepted", done: b.invitation_status === "accepted" },
    { label: "Private code created", done: (b.private_code_revision ?? 0) > 0 },
    { label: "Code test reported", done: (b.private_code_revision ?? 0) > 0 && b.private_code_tested_revision === b.private_code_revision },
    { label: "Enrolled and assigned", done: b.invitation_status === "accepted" && b.assignment_current },
  ];
}

function ShareAssign({
  b,
  total,
  onAssigned,
}: {
  b: Beneficiary;
  total: number;
  onAssigned: () => void;
}) {
  const { notify } = useToast();
  const [idx, setIdx] = useState<string>(b.share_index != null ? String(b.share_index) : "");
  async function onClick() {
    try {
      await assignShare(b.id, Number(idx));
      notify("success", `${b.name} assigned share ${idx}.`);
      onAssigned();
    } catch (e) {
      notify("error", (e instanceof Error && e.message) || "The share could not be assigned.");
    }
  }
  return (
    <span className="flex items-center gap-1.5">
      <select
        className="input !w-auto !rounded-lg px-2 py-1.5 text-xs"
        value={idx}
        onChange={(e) => setIdx(e.target.value)}
        aria-label={`Share index for ${b.name}`}
        title="Which recovery share this person receives"
      >
        <option value="">Share…</option>
        {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </select>
      <button type="button" className="btn-ghost !rounded-lg px-2.5 py-1.5 text-xs" disabled={!idx} onClick={onClick}>
        Assign
      </button>
    </span>
  );
}

function EditPerson({ b, released, onClose, onSaved }: { b: Beneficiary; released: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const { notify } = useToast();
  const [name, setName] = useState(b.name);
  const [email, setEmail] = useState(b.email);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const emailChanged = email.trim().toLowerCase() !== b.email;
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await updateBeneficiary(b.id, { name: name.trim(), email: email.trim() });
      onClose();
      notify("success", emailChanged ? `Saved. Now send ${name.trim()} a new invitation.` : "Changes saved.");
      await onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Changes could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Edit ${b.name}`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <div>
          <label className="label" htmlFor="edit-name">Name</label>
          <input id="edit-name" className="input" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="edit-email">Email</label>
          <input id="edit-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {emailChanged && (
          <p role="status" className="text-sm leading-relaxed text-warn">
            Changing the email cancels this person&apos;s invitation and access. Send them a new invitation afterwards.
            {b.share_index !== null && " You also need to run the recovery drill again. Until both are done, your vault may not be able to release."}
            {released && " This also cancels a release email that has not started sending. An email already in flight cannot be recalled. You must send a fresh invitation to this release-roster person at the new address."}
          </p>
        )}
        {name.trim() !== b.name && (b.private_code_revision ?? 0) > 0 && <p className="text-sm text-warn">Their private code is bound to the old name. The private-letter page will pause new saves until you verify the name.</p>}
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
        <div className="mt-1 flex justify-end gap-2">
          <button type="button" className="btn-ghost text-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary text-sm" disabled={busy || !name.trim()}>Save changes</button>
        </div>
      </form>
    </Modal>
  );
}

function PersonCard({ b, total, released, onInvite, onEdit, onRemove, onAssigned }: {
  b: Beneficiary;
  total: number;
  released: boolean;
  onInvite: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onAssigned: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const steps = lifecycle(b);
  const ready = b.invitation_status === "accepted" && b.assignment_current;
  return (
    <li className="surface-lg !p-5">
      <div className="flex items-center gap-3">
        <Avatar name={b.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{b.name}</p>
          <p className="truncate text-xs text-faint">{b.email}</p>
        </div>
        <StatusChip tone={ready ? "success" : statusTone(b.invitation_status)}>
          {ready ? "● Ready" : b.invitation_status}
        </StatusChip>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {b.assignment_current ? (
          <span className="chip !border-success/30 !text-success">Recovery share {b.share_index} · Assigned ✓</span>
        ) : !released ? (
          <ShareAssign b={b} total={total} onAssigned={onAssigned} />
        ) : (
          <span className="text-faint">No current recovery share</span>
        )}
        <span className="text-faint">
          {b.invitation_status === "accepted" ? "Invitation accepted" : b.invitation_status === "late_claimed" ? "Signed in after release" : b.invitation_status === "sent" ? "Invitation sent" : "Not yet invited"}
        </span>
        {(b.private_code_revision ?? 0) > 0 && <span className="chip">Private code {b.private_code_tested_revision === b.private_code_revision ? "test reported ✓" : "not tested"}</span>}
        {(b.private_message_count ?? 0) > 0 && <span className="chip">{b.private_message_count} private {b.private_message_count === 1 ? "letter" : "letters"}</span>}
        <button
          type="button"
          className="btn-text ml-auto pl-3 font-medium"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          Manage
          <ArrowRight className={clsx("h-3.5 w-3.5 transition-transform", expanded && "rotate-90")} />
        </button>
      </div>

      {/* Lifecycle */}
      <ol className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label={`Setup progress for ${b.name}`}>
        {steps.map((s, i) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span className={clsx("font-medium", s.done ? "text-success" : "text-faint")}>
              {s.done ? "●" : "○"} {s.label}
            </span>
            {i < steps.length - 1 && <span className="text-faint">→</span>}
          </li>
        ))}
      </ol>

      {expanded && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
          {b.invitation_status !== "accepted" && b.invitation_status !== "late_claimed" && (
            <button type="button" className="btn-ghost !rounded-lg px-2.5 py-1.5 text-xs" onClick={onInvite}>
              <Send className="h-3.5 w-3.5" />
              {b.invitation_status === "pending" ? "Invite" : "Invite again"}
            </button>
          )}
          <Link className="btn-ghost !rounded-lg px-2.5 py-1.5 text-xs" href="/vault/private">Private code and letters</Link>
          <button type="button" className="btn-ghost !rounded-lg px-2.5 py-1.5 text-xs" aria-label={`Edit ${b.name}`} onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </button>
          <button
            type="button"
            className="btn-ghost !rounded-lg px-2.5 py-1.5 text-xs hover:!border-danger/50 hover:text-danger"
            aria-label={`Remove ${b.name}`}
            title="Remove"
            onClick={onRemove}
          >
            <UserX className="h-3.5 w-3.5" />
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

export default function BeneficiariesPage() {
  const { notify } = useToast();
  const [rows, setRows] = useState<Beneficiary[]>([]);
  const [threshold, setThreshold] = useState(2);
  const [total, setTotal] = useState(3);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [err, setErr] = useState("");
  const [link, setLink] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<Beneficiary | null>(null);
  const [editing, setEditing] = useState<Beneficiary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [vaultInitialized, setVaultInitialized] = useState<boolean | null>(null);
  const [released, setReleased] = useState(false);

  async function refresh() {
    try {
      const [list, policy, readiness, status] = await Promise.all([
        listBeneficiaries(), getRecoveryPolicy().catch(() => null), getReadiness().catch(() => null), getVaultStatus().catch(() => null),
      ]);
      setReleased(status?.status === "triggered");
      setRows(list);
      setVaultInitialized(readiness?.initialized ?? null);
      if (policy) {
        setThreshold(policy.recovery_threshold);
        setTotal(policy.recovery_total);
      }
      setLoadFailed(false);
    } catch (e) {
      setLoadFailed(true);
      throw e;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function onAdd() {
    setErr("");
    try {
      await addBeneficiary({ name: name.trim(), email: email.trim() });
      setName("");
      setEmail("");
      setShowAdd(false);
      await refresh();
      notify("success", "Trusted person added.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Add failed");
    }
  }

  async function onInvite(b: Beneficiary) {
    try {
      const r = await inviteBeneficiary(b.id);
      setLink(r.invitation_link ?? "");
      await refresh();
      notify("success", r.invitation_link ? `Invitation link ready for ${b.name}.` : `Invitation email queued for ${b.name}.`);
    } catch (e) {
      notify("error", (e instanceof Error && e.message) || "The invitation could not be sent.");
    }
  }

  async function onRemove() {
    if (!confirmRemove) return;
    try {
      await deleteBeneficiary(confirmRemove.id);
      setConfirmRemove(null);
      await refresh();
      notify("success", "Trusted person removed.");
    } catch (e) {
      notify("error", (e instanceof Error && e.message) || "This person could not be removed.");
    }
  }

  // Cryptographic readiness counts assigned share indexes, not beneficiary
  // rows: a vault is recoverable once at least k shares have a distribution
  // path. Full distribution (all n assigned) is recommended but not required.
  const assigned = rows.filter((b) => b.assignment_current && b.invitation_status === "accepted").length;

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="supporting">Beneficiaries</p>
          <h1 className="page-title mt-1">People</h1>
          <p className="supporting mt-2">People you trust to receive your legacy.</p>
        </div>
        <button type="button" className="btn-primary text-sm" disabled={released} onClick={() => setShowAdd((v) => !v)}>
          <UserPlus className="h-4 w-4" />
          Add person
        </button>
      </div>

      {!loadFailed && <div className="mt-6">
        {vaultInitialized === false ? <div className="surface-lg">
          <h2 className="section-title">Recovery shares come after vault setup</h2>
          <p className="supporting mt-2">You can add trusted people now. Set up your vault from the dashboard before assigning shares.</p>
          <Link className="btn-secondary mt-4" href="/home">Go to dashboard</Link>
        </div> : <>
          <RecoveryReadiness assigned={assigned} threshold={threshold} total={total} />
          {!released && assigned < threshold && rows.some(b => (b.private_message_count ?? 0) > 0) &&
            <p className="mt-3 text-center text-sm text-warn" role="status">Saved, but private letters cannot be delivered yet. {assigned} of {threshold} share holders have accepted.</p>}
          <p className="mt-2 text-center text-xs text-faint">
            Assignment metadata · {threshold} of {total} {total === 1 ? "person" : "people"} required
          </p>
        </>}
      </div>}

      {showAdd && (
        <div className="surface-lg mt-4">
          <h2 className="flex items-center gap-2 font-semibold">
            <UserPlus className="h-4 w-4 text-accent" />
            Add person
          </h2>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <label className="label" htmlFor="ben-name">Name</label>
              <input id="ben-name" className="input" placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex-1">
              <label className="label" htmlFor="ben-email">Email</label>
              <input id="ben-email" className="input" placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button type="button" className="btn-primary shrink-0 self-end" onClick={onAdd}>
              Add
            </button>
          </div>
          {err && <p role="alert" className="mt-2 text-sm text-danger">{err}</p>}
        </div>
      )}

      <div className="mt-4">
        {loading ? (
          <div className="surface-lg flex items-center gap-2 text-sm text-muted" aria-busy="true" aria-label="Loading trusted people">
            <Spinner />
            Loading trusted people…
          </div>
        ) : loadFailed ? (
          <LoadError title="Your trusted people could not be loaded" onRetry={() => refresh().catch(() => {})} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title="No trusted people yet"
            hint="Add the people who should receive your vault if you go inactive. They receive an invitation email. Distribute their recovery shares separately."
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((b) => (
              <PersonCard
                key={b.id}
                b={b}
                total={total}
                released={released}
                onInvite={() => onInvite(b)}
                onEdit={() => setEditing(b)}
                onRemove={() => setConfirmRemove(b)}
                onAssigned={refresh}
              />
            ))}
          </ul>
        )}
      </div>

      {link && (
        <div className="surface-lg mt-4 flex flex-col gap-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Link2 className="h-4 w-4 text-accent" />
            Invitation link — send it yourself, out-of-band
          </p>
          <code className="break-all rounded-xl bg-raised p-3 font-mono text-xs">{link}</code>
          <div><CopyButton text={link} label="Copy link" /></div>
        </div>
      )}

      {editing && <EditPerson b={editing} released={released} onClose={() => setEditing(null)} onSaved={refresh} />}

      {confirmRemove && (
        <Modal title="Remove trusted person" onClose={() => setConfirmRemove(null)}>
          <p className="text-sm leading-relaxed text-muted">
            Remove <strong className="text-text">{confirmRemove.name}</strong>? Their
            invitation is revoked. Note: a share already handed out cannot be unshared —
            removing an assignment or resharing the same key cannot revoke an old quorum.
          </p>
          {(confirmRemove.private_message_count ?? 0) > 0 && <p className="mt-3 text-sm text-warn">Delete this person&apos;s private letters first.</p>}
          {released && <p className="mt-3 text-sm text-warn">Removing this person cancels their pending release email and access. An email already in flight cannot be recalled.</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="btn-ghost text-sm" onClick={() => setConfirmRemove(null)}>
              Cancel
            </button>
            <button type="button" className="btn-danger text-sm" disabled={(confirmRemove.private_message_count ?? 0) > 0} onClick={onRemove}>
              Remove
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
