// Version 2 private letters. All key material remains in the browser.
import { b64decode, b64encode, randomBytes, zeroMemory } from "./crypto";

const te = new TextEncoder();
const td = new TextDecoder();
const prefix = "legacylock-v2";

export function privateAad(purpose: "owner key" | "private code" | "code check" | "letter key" | "private letter", vaultId: number, recipientId = 0, clientId = "", version = 0): Uint8Array<ArrayBuffer> {
  const fields = [prefix, purpose, String(vaultId)];
  if (purpose !== "owner key") fields.push(String(recipientId));
  if (purpose === "letter key" || purpose === "private letter") fields.push(clientId, String(version));
  return te.encode(JSON.stringify(fields));
}

/** WebCrypto reports a wrong key as a DOMException with an empty or technical message. */
export function privateError(error: unknown, fallback: string): string {
  return error instanceof Error && !(error instanceof DOMException) && error.message ? error.message : fallback;
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error("Invalid private key length");
  return crypto.subtle.importKey("raw", new Uint8Array(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(raw: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<string> {
  const nonce = randomBytes(12);
  const key = await aesKey(raw);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(nonce), additionalData: new Uint8Array(aad) }, key, new Uint8Array(plaintext)));
  const envelope = new Uint8Array(nonce.length + ciphertext.length);
  envelope.set(nonce);
  envelope.set(ciphertext, nonce.length);
  return b64encode(envelope);
}

export async function open(raw: Uint8Array, envelope: string, aad: Uint8Array): Promise<Uint8Array> {
  const bytes = b64decode(envelope);
  if (bytes.length < 28) throw new Error("Private envelope is incomplete");
  const key = await aesKey(raw);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new Uint8Array(aad) }, key, bytes.slice(12)));
}

async function deriveOwnerKek(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  if (salt.length !== 16) throw new Error("Invalid owner key salt");
  const base = await crypto.subtle.importKey("raw", te.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations: 600_000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export interface OwnerMaterial {
  wrapped_owner_key: string;
  owner_key_crypto_version: 2;
  owner_key_kdf_algorithm: "PBKDF2-SHA256";
  owner_key_kdf_salt: string;
  owner_key_kdf_parameters: { iterations: 600000 };
}

async function sealWithKey(key: CryptoKey, plaintext: Uint8Array, aad: Uint8Array): Promise<string> {
  const nonce = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(nonce), additionalData: new Uint8Array(aad) }, key, new Uint8Array(plaintext)));
  const envelope = new Uint8Array(nonce.length + ct.length);
  envelope.set(nonce);
  envelope.set(ct, nonce.length);
  return b64encode(envelope);
}

export async function wrapOwnerKey(ownerKey: Uint8Array, passphrase: string, vaultId: number): Promise<OwnerMaterial> {
  const salt = randomBytes(16);
  const kek = await deriveOwnerKek(passphrase, salt);
  return { wrapped_owner_key: await sealWithKey(kek, ownerKey, privateAad("owner key", vaultId)),
    owner_key_crypto_version: 2, owner_key_kdf_algorithm: "PBKDF2-SHA256", owner_key_kdf_salt: b64encode(salt),
    owner_key_kdf_parameters: { iterations: 600_000 } };
}

export async function unwrapOwnerKey(passphrase: string, vaultId: number, material: OwnerMaterial): Promise<Uint8Array> {
  if (material.owner_key_crypto_version !== 2 || material.owner_key_kdf_algorithm !== "PBKDF2-SHA256" || material.owner_key_kdf_parameters?.iterations !== 600_000) throw new Error("Unsupported owner key material");
  const bytes = b64decode(material.wrapped_owner_key);
  if (bytes.length !== 60) throw new Error("Invalid wrapped owner key");
  const kek = await deriveOwnerKek(passphrase, b64decode(material.owner_key_kdf_salt));
  const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: privateAad("owner key", vaultId) }, kek, bytes.slice(12)));
  if (raw.length !== 32) throw new Error("Invalid owner key");
  return raw;
}

function hex(bytes: Uint8Array): string { return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""); }
function unhex(value: string): Uint8Array { return new Uint8Array(value.match(/../g)!.map(pair => parseInt(pair, 16))); }

export async function formatPrivateCode(code: Uint8Array): Promise<string> {
  if (code.length !== 32) throw new Error("Invalid private code");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(code)));
  return `LLP1-${hex(code)}-${hex(digest.slice(0, 4))}`;
}

export async function parsePrivateCode(text: string): Promise<Uint8Array> {
  const normalized = text.trim().replace(/\s/g, "").toLowerCase();
  const match = /^llp1-([0-9a-f]{64})-([0-9a-f]{8})$/.exec(normalized);
  if (!match) throw new Error("Private code format is invalid");
  const code = unhex(match[1]);
  const formatted = await formatPrivateCode(code);
  if (formatted.toLowerCase() !== normalized) { zeroMemory(code); throw new Error("Private code checksum does not match"); }
  return code;
}

export async function createPrivateCode(ownerKey: Uint8Array, vaultId: number, recipientId: number, recipientName: string) {
  const code = randomBytes(32);
  try {
    const text = await formatPrivateCode(code);
    return { text, ...await lockPrivateCode(ownerKey, code, vaultId, recipientId, recipientName) };
  } finally { zeroMemory(code); }
}

export async function lockPrivateCode(ownerKey: Uint8Array, code: Uint8Array, vaultId: number, recipientId: number, recipientName: string) {
  return {
    wrapped_private_code: await seal(ownerKey, te.encode(JSON.stringify({ code: b64encode(code), recipient_name: recipientName })), privateAad("private code", vaultId, recipientId)),
    private_code_check: await seal(code, new Uint8Array(), privateAad("code check", vaultId, recipientId)),
  };
}

export async function openEscrowedCode(ownerKey: Uint8Array, vaultId: number, recipientId: number, envelope: string): Promise<{ code: Uint8Array; recipientName: string }> {
  const plain = await open(ownerKey, envelope, privateAad("private code", vaultId, recipientId));
  try {
    const value = JSON.parse(td.decode(plain)) as { code: string; recipient_name: string };
    const code = b64decode(value.code);
    if (code.length !== 32) throw new Error("Stored private code is invalid");
    if (typeof value.recipient_name !== "string") throw new Error("Stored recipient name is invalid");
    return { code, recipientName: value.recipient_name };
  } finally { zeroMemory(plain); }
}

export async function escrowedCode(ownerKey: Uint8Array, vaultId: number, recipientId: number, envelope: string, recipientName: string): Promise<Uint8Array> {
  const opened = await openEscrowedCode(ownerKey, vaultId, recipientId, envelope);
  if (opened.recipientName !== recipientName) { zeroMemory(opened.code); throw new Error("Recipient name changed; verify identity before showing this code"); }
  return opened.code;
}

export async function checkPrivateCode(code: Uint8Array, vaultId: number, recipientId: number, envelope: string): Promise<void> {
  const result = await open(code, envelope, privateAad("code check", vaultId, recipientId));
  if (result.length !== 0) throw new Error("Private code check failed");
}

export interface PrivateLetter { title: string; text: string; category: string; tags: string[]; saved_at: string }
export function newPrivateMessageId(): string { return hex(randomBytes(16)); }

export async function encryptPrivateLetter(code: Uint8Array, vaultId: number, recipientId: number, clientId: string, contentVersion: number, letter: PrivateLetter) {
  if (!/^[0-9a-f]{32}$/.test(clientId)) throw new Error("Invalid private message ID");
  const plaintext = te.encode(JSON.stringify(letter));
  if (plaintext.length > 1024 * 1024) throw new Error("Private letter exceeds 1 MiB");
  const mek = randomBytes(32);
  try {
    const nonce = randomBytes(12);
    const mekKey = await aesKey(mek);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(nonce), additionalData: privateAad("private letter", vaultId, recipientId, clientId, contentVersion) }, mekKey, new Uint8Array(plaintext)));
    return {
      ciphertext: b64encode(ciphertext),
      crypto_metadata: { iv: b64encode(nonce) },
      crypto_version: 2 as const,
      wrapped_mek: await seal(code, mek, privateAad("letter key", vaultId, recipientId, clientId, contentVersion)),
    };
  } finally { zeroMemory(mek); zeroMemory(plaintext); }
}

export async function decryptPrivateLetter(code: Uint8Array, vaultId: number, recipientId: number, clientId: string, contentVersion: number, ciphertext: string, wrappedMek: string, metadata: { iv: string }): Promise<PrivateLetter> {
  if (Object.keys(metadata).length !== 1 || b64decode(metadata.iv).length !== 12 || b64decode(ciphertext).length < 17 || b64decode(wrappedMek).length !== 60) throw new Error("Invalid private letter envelope");
  const mek = await open(code, wrappedMek, privateAad("letter key", vaultId, recipientId, clientId, contentVersion));
  try {
    if (mek.length !== 32) throw new Error("Invalid private message key");
    const mekKey = await aesKey(mek);
    const plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64decode(metadata.iv), additionalData: privateAad("private letter", vaultId, recipientId, clientId, contentVersion) }, mekKey, b64decode(ciphertext)));
    try { return JSON.parse(td.decode(plaintext)) as PrivateLetter; }
    finally { zeroMemory(plaintext); }
  } finally { zeroMemory(mek); }
}

export async function rewrapPrivateMek(oldCode: Uint8Array, newCode: Uint8Array, vaultId: number, recipientId: number, clientId: string, contentVersion: number, wrappedMek: string): Promise<string> {
  const mek = await open(oldCode, wrappedMek, privateAad("letter key", vaultId, recipientId, clientId, contentVersion));
  try { return await seal(newCode, mek, privateAad("letter key", vaultId, recipientId, clientId, contentVersion)); }
  finally { zeroMemory(mek); }
}
