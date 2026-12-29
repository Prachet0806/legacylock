// CryptoSessionManager — the ONLY holder of the owner's unwrapped VMK.
//
// The raw key never leaves this module: components get { unlocked, unlock,
// lock } plus operations (encrypt/decrypt/rewrap/split) that run against the
// internally held key. In-memory only — cleared on lock and tab close.

import {
  CRYPTO_VERSION,
  createWrappedVmk,
  decryptMessage,
  encryptMessage,
  rewrapVMK,
  unlockVMK,
  zeroMemory,
  type EncryptedMessagePayload,
  type WrappedVmkMaterial,
} from "./crypto";
import { newRecoveryGeneration, reconstructVMK, splitVMK } from "./shamir";
import { type OwnerMaterial, unwrapOwnerKey, wrapOwnerKey } from "./private-crypto";

let vmk: Uint8Array | null = null;
let ownerKey: Uint8Array | null = null;
let epoch = 0;
let binding: string | null = null;
let revision = 0;
const HIDDEN_LOCK_MS = 5 * 60 * 1000;
const IDLE_LOCK_MS = 15 * 60 * 1000;
// Saving recovery shares means leaving this tab: to print, to open another app, to walk to a safe.
const SHARES_LOCK_MS = 60 * 60 * 1000;
let sharesOnScreen = false;
const hiddenLimit = () => (sharesOnScreen ? SHARES_LOCK_MS : HIDDEN_LOCK_MS);
const idleLimit = () => (sharesOnScreen ? SHARES_LOCK_MS : IDLE_LOCK_MS);
/** Allow a longer absence while new shares are shown. Locking always restores the normal limits. */
export function setSharesOnScreen(value: boolean): void {
  sharesOnScreen = value;
}
let hiddenAt: number | null = null;
let lastActivityAt: number | null = null;
export const currentEpoch = () => epoch;
export const materialRevision = () => revision;
export function bindVault(identity: string, material: number): void {
  const next = `${identity}:${material}`;
  if (binding !== next) lockVault();
  binding = next;
  revision = material;
}
export function assertEpoch(value: number): void {
  enforceLockDeadline();
  if (epoch !== value) throw new Error("Session changed; unlock again");
}
export function recover(shares: string[], threshold: number, generation?: string): void {
  adopt(reconstructVMK(shares, threshold, generation));
}
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function isUnlocked(): boolean {
  enforceLockDeadline();
  return vmk !== null;
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function lockVault(): void {
  epoch++;
  if (vmk) zeroMemory(vmk);
  if (ownerKey) zeroMemory(ownerKey);
  vmk = null;
  ownerKey = null;
  hiddenAt = null;
  lastActivityAt = null;
  sharesOnScreen = false;
  notify();
}

export function enforceLockDeadline(now: number = Date.now()): void {
  if (vmk && ((hiddenAt !== null && now - hiddenAt >= hiddenLimit())
      || (lastActivityAt !== null && now - lastActivityAt >= idleLimit()))) {
    lockVault();
  }
}

export function noteVaultActivity(): void {
  enforceLockDeadline();
  if (vmk && (typeof document === "undefined" || !document.hidden)) lastActivityAt = Date.now();
}

export function noteVaultVisibility(hidden: boolean): void {
  enforceLockDeadline();
  if (vmk) hiddenAt = hidden ? (hiddenAt ?? Date.now()) : null;
}

export function millisecondsUntilVaultLock(): number | null {
  enforceLockDeadline();
  if (!vmk || lastActivityAt === null) return null;
  const deadlines = [lastActivityAt + idleLimit()];
  if (hiddenAt !== null) deadlines.push(hiddenAt + hiddenLimit());
  return Math.max(0, Math.min(...deadlines) - Date.now());
}

function requireKey(): Uint8Array {
  enforceLockDeadline();
  if (!vmk) throw new Error("Vault is locked");
  return vmk;
}

function adopt(raw: Uint8Array): void {
  if (vmk) zeroMemory(vmk);
  if (ownerKey) zeroMemory(ownerKey);
  ownerKey = null;
  vmk = new Uint8Array(raw);
  zeroMemory(raw);
  lastActivityAt = Date.now();
  hiddenAt = typeof document !== "undefined" && document.hidden ? Date.now() : null;
  notify();
}

/** Set up a fresh vault: generate VMK + ceremony generation, return all. */
export async function setupVault(
  passphrase: string,
  threshold: number = 2,
  total: number = 3,
): Promise<{ material: WrappedVmkMaterial; shares: string[]; generation: string }> {
  const before = epoch;
  const { vmk: raw, material } = await createWrappedVmk(passphrase);
  if (before !== epoch) { zeroMemory(raw); throw new Error("Session changed; restart setup"); }
  const generation = newRecoveryGeneration();
  const shares = splitVMK(raw, threshold, total, generation);
  adopt(raw);
  return { material, shares, generation };
}

/** Unlock an existing vault from server-provided wrapped material. */
export async function unlockVault(
  passphrase: string,
  material: WrappedVmkMaterial,
  ownerMaterial?: { vaultId: number; material: OwnerMaterial },
): Promise<void> {
  const before = epoch;
  const raw = await unlockVMK(passphrase, material);
  let privateRaw: Uint8Array | null = null;
  try {
    if (ownerMaterial) privateRaw = await unwrapOwnerKey(passphrase, ownerMaterial.vaultId, ownerMaterial.material);
  } catch (e) { zeroMemory(raw); throw e; }
  if (before !== epoch) { zeroMemory(raw); zeroMemory(privateRaw); throw new Error("Session changed; unlock again"); }
  adopt(raw);
  if (ownerKey) zeroMemory(ownerKey);
  ownerKey = privateRaw;
}

export function hasOwnerKey(): boolean { enforceLockDeadline(); return ownerKey !== null; }
export async function withOwnerKey<T>(fn: (raw: Uint8Array) => Promise<T>): Promise<T> {
  enforceLockDeadline();
  if (!ownerKey) throw new Error("Unlock the owner key with your vault passphrase");
  // Locking zeroes ownerKey in place; without a copy, work in progress would encrypt with zeros.
  const copy = new Uint8Array(ownerKey);
  try { return await fn(copy); }
  finally { zeroMemory(copy); }
}
export async function unlockOwnerKey(passphrase: string, vaultId: number, material: OwnerMaterial): Promise<void> {
  const before = epoch;
  requireKey();
  const raw = await unwrapOwnerKey(passphrase, vaultId, material);
  if (before !== epoch) { zeroMemory(raw); throw new Error("Session changed; unlock again"); }
  if (ownerKey) zeroMemory(ownerKey);
  ownerKey = raw;
}

export async function createOwnerKey(passphrase: string, vaultId: number, vaultMaterial: WrappedVmkMaterial): Promise<{ key: Uint8Array; material: OwnerMaterial }> {
  const expected = requireKey();
  const checked = await unlockVMK(passphrase, vaultMaterial);
  try {
    if (checked.length !== expected.length || !checked.every((value, index) => value === expected[index])) throw new Error("Vault passphrase did not match");
  } finally { zeroMemory(checked); }
  const key = crypto.getRandomValues(new Uint8Array(32));
  try { return { key, material: await wrapOwnerKey(key, passphrase, vaultId) }; }
  catch (e) { zeroMemory(key); throw e; }
}

export async function encrypt(plaintext: string): Promise<EncryptedMessagePayload> {
  const before = epoch;
  if (new TextEncoder().encode(plaintext).length > 1024 * 1024) throw new Error("Secret text exceeds 1 MiB");
  const result = await encryptMessage(plaintext, requireKey());
  assertEpoch(before);
  return result;
}

export async function decrypt(payload: EncryptedMessagePayload): Promise<string> {
  const before = epoch;
  const result = await decryptMessage(payload, requireKey());
  assertEpoch(before);
  return result;
}

/** Re-wrap the SAME VMK under a new passphrase (no re-encrypt, shares stay valid). */
export async function rewrap(newPassphrase: string, vaultId?: number): Promise<WrappedVmkMaterial & { owner?: OwnerMaterial }> {
  const before = epoch;
  const result = await rewrapVMK(requireKey(), newPassphrase);
  const checked = await unlockVMK(newPassphrase, result);
  try {
    assertEpoch(before);
    if (!checked.every((value, index) => value === requireKey()[index])) throw new Error("Wrapping verification failed");
    if (vaultId !== undefined && ownerKey) return { ...result, owner: await withOwnerKey(raw => wrapOwnerKey(raw, newPassphrase, vaultId)) };
    return result;
  } finally { zeroMemory(checked); }
}

export { CRYPTO_VERSION };

export function reshare(threshold: number, total: number): {shares:string[]; generation:string} {
  const generation = newRecoveryGeneration();
  return {generation, shares:splitVMK(requireKey(), threshold, total, generation)};
}

export async function verifyRecovery(shares:string[], threshold:number, generation:string):Promise<void> {
  const before = epoch;
  const raw = reconstructVMK(shares, threshold, generation);
  try {
    const current = requireKey();
    if (raw.length !== current.length || !raw.every((byte, index) => byte === current[index])) throw new Error("Recovery shares do not match this vault");
    assertEpoch(before);
  }
  finally { zeroMemory(raw); }
}
