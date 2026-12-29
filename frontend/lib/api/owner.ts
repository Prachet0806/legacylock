// Owner-session API wrappers — mirrors backend owner routers.
import { ownerFetch, publicFetch, sessionChanged } from "./transport";

export interface MeOut {
  id: number;
  email: string;
  email_verified?: boolean;
}
export const getMe = () => ownerFetch<MeOut>("/auth/me");
export const logout = async () => {
  sessionChanged();
  try { return await publicFetch<{ message: string }>("/auth/logout", { method: "POST" }); }
  finally { sessionChanged(); }
};

export interface MessageMeta {
  id: number;
  label: string;
  created_at: string;
  category?: string | null;
  crypto_version?: number;
  recipient_id?: number | null;
  private_message_id?: string | null;
  content_version?: number | null;
}
export interface MessageDetail {
  id: number;
  label: string;
  ciphertext: string;
  wrapped_mek: string;
  crypto_version: number;
  // Canonical shape: the IV lives inside crypto_metadata ({ iv }).
  crypto_metadata: Record<string, unknown>;
  created_at: string;
  category?: string | null;
  coverage_tags?: string[];
  recipient_id?: number | null;
  private_message_id?: string | null;
  content_version?: number | null;
  code_revision?: number | null;
  vault_id?: number | null;
}

export const listMessages = (beforeId?: number) => ownerFetch<MessageMeta[]>(`/vault/messages?kind=shared&limit=50${beforeId ? `&before_id=${beforeId}` : ""}`);
export const getMessage = (id: number) => ownerFetch<MessageDetail>(`/vault/messages/${id}`);

/** IV lives inside crypto_metadata ({ iv: base64 }). Empty string if absent. */
export function ivOf(meta: Record<string, unknown> | null | undefined): string {
  const iv = meta?.iv;
  return typeof iv === "string" ? iv : "";
}
export const createMessage = (body: {
  material_revision: number;
  label: string;
  ciphertext: string;
  wrapped_mek: string;
  crypto_version?: number;
  crypto_metadata?: Record<string, unknown>;
  category?: string | null;
  coverage_tags?: string[];
}) =>
  ownerFetch<{ id: number }>("/vault/messages", { method: "POST", body: JSON.stringify(body) });
export const updateMessage = (id: number, body: Pick<Parameters<typeof createMessage>[0],
  "material_revision" | "label" | "ciphertext" | "wrapped_mek" | "crypto_metadata" | "category">) =>
  ownerFetch<{ id: number }>(`/vault/messages/${id}`, { method: "PUT", body: JSON.stringify(body) });
export const deleteMessage = (id: number) =>
  ownerFetch<void>(`/vault/messages/${id}`, { method: "DELETE" });

export interface CryptoMaterial {
  vault_id: number;
  material_revision: number;
  wrapped_vmk: string | null;
  vmk_crypto_version: number | null;
  vmk_kdf_algorithm: string | null;
  vmk_kdf_salt: string | null;
  vmk_kdf_parameters: { iterations: number } | null;
  wrapped_owner_key: string | null;
  owner_key_crypto_version: number | null;
  owner_key_kdf_algorithm: string | null;
  owner_key_kdf_salt: string | null;
  owner_key_kdf_parameters: { iterations: 600000 } | null;
  private_authoring_enabled: boolean;
}
export const getCryptoMaterial = () => ownerFetch<CryptoMaterial>("/vault/crypto-material");
export const putCryptoMaterial = (body: {
  expected_revision: number;
  wrapped_vmk: string;
  vmk_crypto_version: 1;
  vmk_kdf_algorithm: "PBKDF2-SHA256";
  vmk_kdf_salt: string;
  vmk_kdf_parameters: { iterations: number };
  wrapped_owner_key?: string;
  owner_key_crypto_version?: 2;
  owner_key_kdf_algorithm?: "PBKDF2-SHA256";
  owner_key_kdf_salt?: string;
  owner_key_kdf_parameters?: { iterations: 600000 };
}) => ownerFetch<{ message: string }>("/vault/crypto-material", { method: "PUT", body: JSON.stringify(body) });

export const putOwnerKey = (body: { expected_revision: number; wrapped_owner_key: string; owner_key_crypto_version: 2; owner_key_kdf_algorithm: "PBKDF2-SHA256"; owner_key_kdf_salt: string; owner_key_kdf_parameters: { iterations: 600000 } }) =>
  ownerFetch<{ material_revision: number }>("/vault/owner-key", { method: "PUT", body: JSON.stringify(body) });
export interface PrivateCodeRecord {
  vault_id: number; recipient_id: number; recipient_name: string; material_revision: number;
  code_revision: number; wrapped_private_code: string | null; private_code_check: string | null;
  messages: { id: number; private_message_id: string; content_version: number; wrapped_mek: string; code_revision: number }[];
}
export const getPrivateCode = (id: number) => ownerFetch<PrivateCodeRecord>(`/vault/private-codes/${id}`);
export const putPrivateCode = (id: number, body: { material_revision: number; expected_code_revision: number; wrapped_private_code: string; private_code_check: string; rewrapped_meks: Record<number, { content_version: number; wrapped_mek: string }> }) =>
  ownerFetch<{ code_revision: number }>(`/vault/private-codes/${id}`, { method: "PUT", body: JSON.stringify(body) });
export interface PrivateMessageBody { material_revision: number; recipient_id: number; private_message_id: string; content_version: number; code_revision: number; ciphertext: string; wrapped_mek: string; crypto_version: 2; crypto_metadata: { iv: string } }
export const createPrivateMessage = (body: PrivateMessageBody) => ownerFetch<{ id: number }>("/vault/private-messages", { method: "POST", body: JSON.stringify(body) });
export const updatePrivateMessage = (id: number, body: PrivateMessageBody) => ownerFetch<{ id: number; content_version: number }>(`/vault/private-messages/${id}`, { method: "PUT", body: JSON.stringify(body) });

export interface RecoveryPolicy {
  ceremony_id?: number;
  material_revision?: number;
  recovery_threshold: number;
  recovery_total: number;
  recovery_generation?: string | null;
  recovery_status?: string;
}
export const getRecoveryPolicy = () => ownerFetch<RecoveryPolicy>("/vault/recovery-policy");
export interface Readiness {
  initialized:boolean; material_revision:number; ceremony_status:string; generation:string|null;
  threshold:number; total:number; eligible_assignments:number; quorum_assigned:boolean;
  assignment_signature:string; armed:boolean; owner_reported_drill:{reported_at:string}|null;
  independently_verified_possession:boolean;
}
export const getReadiness = () => ownerFetch<Readiness>("/vault/readiness");
export const reportDrill = (body:{material_revision:number;assignment_signature:string;generation:string}) => ownerFetch<{message:string}>("/vault/drill", {method:"POST",body:JSON.stringify(body)});
export const postRecoveryCeremony = (body: {
  expected_revision: number;
  initial_material?: Parameters<typeof putCryptoMaterial>[0];
  recovery_threshold: number;
  recovery_total: number;
  recovery_generation: string;
}) => ownerFetch<RecoveryPolicy>("/vault/recovery-ceremony", { method: "POST", body: JSON.stringify(body) });

export const finalizeCeremony = (id: number, stored_indexes: number[]) => ownerFetch<{material_revision: number}>(`/vault/recovery-ceremony/${id}/finalize`, {method:"POST", body:JSON.stringify({stored_indexes})});

export interface VaultStatus {
  status: string;
  grace_started_at: string | null;
  triggered_at: string | null;
  updated_at: string;
  recovery_threshold?: number;
  recovery_total?: number;
  release_hold: boolean;
  armed: boolean;
}
export const getVaultStatus = () => ownerFetch<VaultStatus>("/vault/status");
export const manualTrigger = (password: string, confirm: true) =>
  ownerFetch<{ message: string; triggered_at: string }>("/vault/trigger", {
    method: "POST",
    body: JSON.stringify({ password, confirm }),
  });

export interface Beneficiary {
  id: number;
  name: string;
  email: string;
  share_index: number | null;
  assignment_current: boolean;
  invitation_status: string;
  invitation_sent_at: string | null;
  invitation_accepted_at: string | null;
  created_at: string;
  private_code_revision?: number;
  private_code_tested_revision?: number;
  private_message_count?: number;
}
export const listBeneficiaries = () => ownerFetch<Beneficiary[]>("/beneficiaries");
export const addBeneficiary = (body: { name: string; email: string }) =>
  ownerFetch<{ id: number }>("/beneficiaries", { method: "POST", body: JSON.stringify(body) });
export const updateBeneficiary = (id: number, body: { name: string; email: string }) =>
  ownerFetch<{ message: string }>(`/beneficiaries/${id}`, { method: "PUT", body: JSON.stringify(body) });
export const deleteBeneficiary = (id: number) =>
  ownerFetch<void>(`/beneficiaries/${id}`, { method: "DELETE" });
export const inviteBeneficiary = (id: number) =>
  ownerFetch<{ invitation_link?: string; beneficiary_id: number }>(`/beneficiaries/${id}/invite`, {
    method: "POST",
  });
export const assignShare = (beneficiaryId: number, share_index: number) =>
  ownerFetch<{ message: string; share_index: number }>(
    `/beneficiaries/${beneficiaryId}/assign-share`,
    { method: "POST", body: JSON.stringify({ share_index }) },
  );

export interface HeartbeatConfig {
  interval_days: number;
  grace_days: number;
  last_check_in: string | null;
  updated_at?: string;
  armed: boolean;
  release_at?: string | null;
}
export const getHeartbeat = () => ownerFetch<HeartbeatConfig>("/heartbeat");
export const putHeartbeat = (body: { interval_days: number; grace_days: number }) =>
  ownerFetch<{ message: string }>("/heartbeat", { method: "PUT", body: JSON.stringify(body) });
/** The shell and the open page both show check-in state, and either can check in. */
export const CHECKED_IN_EVENT = "legacylock-checked-in";
export const checkin = async () => {
  const result = await ownerFetch<{ message: string; last_check_in?: string }>("/heartbeat/checkin", { method: "POST" });
  window.dispatchEvent(new Event(CHECKED_IN_EVENT));
  return result;
};

export function nextDeadline(cfg: HeartbeatConfig | null): string | null {
  if (!cfg?.last_check_in) return null;
  const ms = new Date(cfg.last_check_in).getTime() + cfg.interval_days * 86400000;
  return new Date(ms).toISOString();
}

export interface Stats {
  message_count: number;
  beneficiary_count: number;
  last_check_in: string | null;
  heartbeat_interval: number | null;
  heartbeat_grace: number | null;
  vault_status: string;
}
export const getStats = () => ownerFetch<Stats>("/stats");
export const wipeVault = (password: string) =>
  ownerFetch<void>("/vault/messages", {
    method: "DELETE",
    body: JSON.stringify({ password, confirm: true }),
  });
