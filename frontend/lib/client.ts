// Backwards-compatible entrypoint — implementation lives in lib/api/.
// New code should import from lib/api/owner or lib/api/beneficiary directly.
export {
  addBeneficiary,
  assignShare,
  checkin,
  createMessage,
  updateBeneficiary,
  updateMessage,
  deleteBeneficiary,
  deleteMessage,
  getCryptoMaterial,
  getHeartbeat,
  getMe,
  getMessage,
  getRecoveryPolicy,
  getStats,
  getVaultStatus,
  inviteBeneficiary,
  ivOf,
  listBeneficiaries,
  listMessages,
  logout,
  manualTrigger,
  postRecoveryCeremony,
  finalizeCeremony,
  putCryptoMaterial,
  putHeartbeat,
  wipeVault,
  type Beneficiary,
  type CryptoMaterial,
  type HeartbeatConfig,
  type MessageDetail,
  type MessageMeta,
  type RecoveryPolicy,
  type Stats,
  type VaultStatus,
} from "./api/owner";
export {
  getAccessStatus,
  getRecoveryMessage,
  listRecoveryMessages,
  revokeBeneficiarySession,
  type RecoveryMessageDetail,
  type RecoveryMessageMeta,
} from "./api/beneficiary";
export type { MeOut } from "./api/owner";

export const MESSAGE_CATEGORIES = [
  "financial",
  "insurance",
  "digital_assets",
  "digital_identity",
  "digital_storage",
  "devices",
  "online_accounts",
  "property",
  "dependents",
  "business",
  "personal",
] as const;
export function categoryLabel(category: string): string {
  const words = category.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export type MessageCategory = (typeof MESSAGE_CATEGORIES)[number];
