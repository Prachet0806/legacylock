// Beneficiary-session API wrappers — cookie-only, never owner refresh.
import { beneficiaryFetch, publicFetch, sessionChanged } from "./transport";

export interface InvitationInfo { owner_email?: string; invitation_status: string; is_expired: boolean }
export const getInvitation = (token: string) =>
  publicFetch<InvitationInfo>("/access/invitation/status", { method: "POST", body: JSON.stringify({ token }) });

export const getAccessStatus = () =>
  beneficiaryFetch<{
    beneficiary_id: number;
  material_revision: number;
  vault_status: string;
    vault_name: string;
    owner_email?: string;
    share_index: number | null;
    recovery_threshold: number;
    recovery_total: number;
    recovery_generation?: string | null;
  }>("/access/status");
export interface RecoveryMessageMeta {
  id: number;
  label: string;
  category: string | null;
  created_at: string;
  crypto_version: number;
  recipient_id: number | null;
  private_message_id: string | null;
  content_version: number | null;
  code_revision: number | null;
}
export interface RecoveryMessageDetail {
  id: number;
  label: string;
  ciphertext: string;
  wrapped_mek: string;
  // Canonical shape: the IV lives inside crypto_metadata ({ iv }).
  crypto_metadata: Record<string, unknown>;
  crypto_version: number;
  category: string | null;
  created_at: string;
  recipient_id: number | null;
  private_message_id: string | null;
  content_version: number | null;
  code_revision: number | null;
  vault_id: number;
}
export const getPrivateCodeCheck = () => beneficiaryFetch<{ vault_id: number; recipient_id: number; code_revision: number; private_code_check: string | null }>("/access/private-code-check");
export const reportPrivateCodeTested = (code_revision: number) => beneficiaryFetch<{ code_revision: number }>("/access/private-code-tested", { method: "POST", body: JSON.stringify({ code_revision }) });
export const listRecoveryMessages = (beforeId?:number) =>
  beneficiaryFetch<RecoveryMessageMeta[]>(`/access/messages?kind=shared&limit=50${beforeId?`&before_id=${beforeId}`:""}`);
export const listPrivateRecoveryMessages = (beforeId?: number) =>
  beneficiaryFetch<RecoveryMessageMeta[]>(`/access/messages?kind=private&limit=50${beforeId ? `&before_id=${beforeId}` : ""}`);
export const getRecoveryMessage = (id: number) =>
  beneficiaryFetch<RecoveryMessageDetail>(`/access/messages/${id}`);
export const revokeBeneficiarySession = async () => {
  sessionChanged();
  try { return await beneficiaryFetch<{ message: string }>("/access/revoke", { method: "POST" }); }
  finally { sessionChanged(); }
};
