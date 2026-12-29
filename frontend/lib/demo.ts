// The public demo. The real screens and the real encryption run in this tab; this file answers
// the API calls from memory, so nothing reaches the server. A reload or leaving the app ends it.
import type { Beneficiary, CryptoMaterial } from "./api/owner";
import { DEMO_PASSPHRASE, setDemoBackend } from "./api/transport";
import { bindVault, encrypt, lockVault, setupVault } from "./crypto-session";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const PEOPLE = ["Arjun Lindqvist", "Sofia Duarte", "Jonas Weber"];
const MESSAGES = [
  { label: "Where the house papers are", category: "property", text: "The deed and the insurance policy are in the blue folder, second drawer of the desk.\n\nThe spare key is with Sofia." },
  { label: "A letter for Arjun", category: "personal", text: "Dear Arjun,\n\nThank you for every Sunday walk. Keep the old camera. It still works, and it was always meant for you." },
  { label: "Email and photo accounts", category: "online_accounts", text: "The family photos are in the shared album. Download them before you close the account.\n\nThe recovery codes are in the blue folder." },
  { label: "Savings account and pension", category: "financial", text: "There is one savings account and one workplace pension. The bank adviser is Ms. Keller.\n\nAsk her for the survivor forms first." },
];

type Person = Beneficiary & { generation: string | null };
type Message = { id: number; label: string; category: string | null; created_at: string; ciphertext: string; wrapped_mek: string; crypto_version: number; crypto_metadata: Record<string, unknown> };
type Policy = { generation: string; threshold: number; total: number };

class Refused extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function createBackend() {
  let nextId = 1;
  let revision = 1;
  let state = "active";
  let triggeredAt: string | null = null;
  let material: Partial<CryptoMaterial> = {};
  let policy: Policy = { generation: "", threshold: 2, total: 3 };
  let draft: (Policy & { id: number }) | null = null;
  let drill: { reported_at: string; signature: string } | null = null;
  const heartbeat = { interval_days: 30, grace_days: 7, last_check_in: ago(2), armed: true };
  let messages: Message[] = [];
  let people: Person[] = [];

  const signature = () => JSON.stringify([policy.generation, ...people.filter(p => p.share_index !== null).map(p => [p.id, p.email, p.share_index, p.generation])]);
  const isCurrent = (p: Person) => p.share_index !== null && p.generation === policy.generation;
  const eligible = () => people.filter(p => isCurrent(p) && p.invitation_status === "accepted").length;
  const currentDrill = () => drill?.signature === signature() ? { reported_at: drill.reported_at } : null;
  const policyOut = () => ({ recovery_threshold: policy.threshold, recovery_total: policy.total, recovery_generation: policy.generation, recovery_status: "READY", material_revision: revision });

  function beforeRelease() { if (state === "triggered") throw new Refused(409, "This vault has been released, so this can no longer change."); }
  function requireReady() { if (eligible() < policy.threshold || !currentDrill()) throw new Refused(409, "Recovery setup is not ready for release"); }
  function find<T extends { id: number }>(rows: T[], id: number): T {
    const row = rows.find(r => r.id === id);
    if (!row) throw new Refused(404, "Not found");
    return row;
  }
  function uniqueEmail(email: string, id?: number) {
    if (people.some(p => p.email === email && p.id !== id)) throw new Refused(409, "Beneficiary with this email already exists");
    return email;
  }

  // Bodies come from this app's own typed API wrappers, never from outside.
  function handle(method: string, path: string, query: URLSearchParams, body: any): unknown {
    const id = Number(/\/(\d+)(?:\/|$)/.exec(path)?.[1]);
    switch (`${method} ${path.replace(/\/\d+(?=\/|$)/, "/:id")}`) {
      case "GET /auth/me": return { id: 0, email: "you@example.com", email_verified: true };
      case "POST /auth/logout": return { message: "Logged out" };

      case "GET /vault/crypto-material": return { ...material, vault_id: 0, material_revision: revision, private_authoring_enabled: false };
      case "PUT /vault/crypto-material": {
        beforeRelease();
        const { expected_revision, ...wrapping } = body;
        if (expected_revision !== revision) throw new Refused(409, "Vault key material changed; unlock again");
        material = wrapping;
        revision++;
        return { message: "Saved" };
      }

      case "GET /vault/messages": {
        const before = Number(query.get("before_id")) || Infinity;
        return messages.filter(m => m.id < before).sort((a, b) => b.id - a.id).slice(0, 50)
          .map(({ id, label, category, created_at, crypto_version }) => ({ id, label, category, created_at, crypto_version }));
      }
      case "POST /vault/messages": {
        beforeRelease();
        const { label, category, ciphertext, wrapped_mek, crypto_metadata } = body;
        const message = { id: nextId++, label, category, ciphertext, wrapped_mek, crypto_metadata, crypto_version: 1, created_at: ago(0) };
        messages.push(message);
        return { id: message.id };
      }
      case "DELETE /vault/messages": messages = []; return undefined;
      case "GET /vault/messages/:id": return find(messages, id);
      case "PUT /vault/messages/:id": {
        beforeRelease();
        const { label, category, ciphertext, wrapped_mek, crypto_metadata } = body;
        Object.assign(find(messages, id), { label, category, ciphertext, wrapped_mek, crypto_metadata });
        return { id };
      }
      case "DELETE /vault/messages/:id": messages = messages.filter(m => m.id !== id); return undefined;

      case "GET /vault/status": return { status: state, armed: heartbeat.armed, release_hold: false, grace_started_at: null, triggered_at: triggeredAt, updated_at: ago(0), recovery_threshold: policy.threshold, recovery_total: policy.total };
      case "GET /vault/recovery-policy": return policyOut();
      case "GET /vault/readiness": return {
        initialized: true, material_revision: revision, ceremony_status: "READY", generation: policy.generation,
        threshold: policy.threshold, total: policy.total, eligible_assignments: eligible(), quorum_assigned: eligible() >= policy.threshold,
        assignment_signature: signature(), armed: heartbeat.armed, owner_reported_drill: currentDrill(), independently_verified_possession: false,
      };
      case "POST /vault/drill": drill = { reported_at: ago(0), signature: body.assignment_signature }; return { message: "Recorded" };
      case "POST /vault/recovery-ceremony":
        beforeRelease();
        draft = { id: nextId++, generation: body.recovery_generation, threshold: body.recovery_threshold, total: body.recovery_total };
        return { ...policyOut(), ceremony_id: draft.id };
      case "POST /vault/recovery-ceremony/:id/finalize":
        beforeRelease();
        if (draft?.id !== id) throw new Refused(409, "Start again with fresh shares");
        policy = draft;
        draft = null;
        revision++;
        // The old shares belong to the old set, so nobody holds a current one.
        people.forEach(p => { p.share_index = null; p.generation = null; });
        return { material_revision: revision };
      case "POST /vault/trigger":
        beforeRelease();
        requireReady();
        state = "triggered";
        triggeredAt = ago(0);
        return { message: "Released", triggered_at: triggeredAt };

      case "GET /beneficiaries": return people.map(p => ({ ...p, assignment_current: isCurrent(p) }));
      case "POST /beneficiaries": {
        beforeRelease();
        const email = String(body.email).trim().toLowerCase();
        if (!body.name || !/^\S+@\S+\.\S+$/.test(email)) throw new Refused(422, "Enter a name and a valid email address.");
        const person: Person = { id: nextId++, name: body.name, email: uniqueEmail(email), share_index: null, generation: null, assignment_current: false, invitation_status: "pending", invitation_sent_at: null, invitation_accepted_at: null, created_at: ago(0) };
        people.push(person);
        return { id: person.id };
      }
      case "PUT /beneficiaries/:id": {
        const person = find(people, id);
        const email = uniqueEmail(String(body.email).trim().toLowerCase(), id);
        if (email !== person.email) Object.assign(person, { email, invitation_status: "pending", invitation_sent_at: null, invitation_accepted_at: null });
        person.name = body.name;
        return { message: "Beneficiary updated" };
      }
      case "DELETE /beneficiaries/:id": people = people.filter(p => p.id !== id); return undefined;
      case "POST /beneficiaries/:id/invite":
        Object.assign(find(people, id), { invitation_status: "sent", invitation_sent_at: ago(0) });
        return { beneficiary_id: id };
      case "POST /beneficiaries/:id/assign-share": {
        beforeRelease();
        const person = find(people, id);
        if (body.share_index > policy.total) throw new Refused(422, `share_index must be between 1 and ${policy.total}`);
        if (people.some(p => p.share_index === body.share_index && p.id !== id)) throw new Refused(409, "share_index already assigned");
        Object.assign(person, { share_index: body.share_index, generation: policy.generation });
        return { message: "Share index assigned", share_index: body.share_index };
      }

      case "GET /heartbeat": return { ...heartbeat, release_at: null };
      case "PUT /heartbeat": {
        beforeRelease();
        const { interval_days, grace_days } = body;
        if (![interval_days, grace_days].every(Number.isInteger) || interval_days < 1 || interval_days > 365 || grace_days < 1 || grace_days > 90 || grace_days > interval_days) throw new Refused(422, "Check the values.");
        Object.assign(heartbeat, { interval_days, grace_days });
        return { message: "Saved" };
      }
      case "POST /heartbeat/checkin":
        beforeRelease();
        requireReady();
        heartbeat.last_check_in = ago(0);
        return { message: "Checked in", last_check_in: heartbeat.last_check_in };
      case "GET /stats": return { message_count: messages.length, beneficiary_count: people.length, last_check_in: heartbeat.last_check_in, heartbeat_interval: heartbeat.interval_days, heartbeat_grace: heartbeat.grace_days, vault_status: state };
    }
    throw new Refused(404, "This is not part of the demo.");
  }

  async function seed() {
    bindVault("owner:0", revision); // the same identity the app shell binds, so the vault stays unlocked
    const vault = await setupVault(DEMO_PASSPHRASE, policy.threshold, policy.total);
    const { wrapped_vmk_b64, vmk_kdf_salt_b64, ...kdf } = vault.material;
    material = { ...kdf, wrapped_vmk: wrapped_vmk_b64, vmk_kdf_salt: vmk_kdf_salt_b64 };
    policy = { ...policy, generation: vault.generation };
    for (const [i, { label, category, text }] of MESSAGES.entries()) {
      const sealed = await encrypt(text);
      messages.push({ id: nextId++, label, category, created_at: ago(20 - i * 4), ciphertext: sealed.ciphertext_b64, wrapped_mek: sealed.wrapped_mek_b64, crypto_version: sealed.v, crypto_metadata: { iv: sealed.iv_b64, v: sealed.v } });
    }
    people = PEOPLE.map((name, i) => ({
      id: nextId++, name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, share_index: i + 1, generation: policy.generation,
      assignment_current: true, invitation_status: "accepted", invitation_sent_at: ago(15), invitation_accepted_at: ago(14), created_at: ago(16),
    }));
    drill = { reported_at: ago(10), signature: signature() };
  }

  async function respond(path: string, init: RequestInit): Promise<Response> {
    const url = new URL(path, "http://demo.invalid");
    try {
      const result = handle((init.method ?? "GET").toUpperCase(), url.pathname, url.searchParams, init.body ? JSON.parse(String(init.body)) : {});
      return result === undefined ? new Response(null, { status: 204 }) : Response.json(result);
    } catch (e) {
      if (e instanceof Refused) return Response.json({ detail: e.message }, { status: e.status });
      throw e;
    }
  }
  return { seed, respond };
}

/** Fill a fresh sample vault, unlocked and ready to open. */
export async function startDemo(): Promise<void> {
  const backend = createBackend();
  setDemoBackend(backend.respond);
  try { await backend.seed(); }
  catch (e) { setDemoBackend(null); lockVault(); throw e; }
}
