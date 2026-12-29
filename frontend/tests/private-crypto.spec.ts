import { expect, test } from "@playwright/test";
import { b64decode, b64encode, createWrappedVmk } from "../lib/crypto";
import * as session from "../lib/crypto-session";
import { checkPrivateCode, createPrivateCode, decryptPrivateLetter, encryptPrivateLetter, escrowedCode, formatPrivateCode, open, parsePrivateCode, privateAad, rewrapPrivateMek, wrapOwnerKey, unwrapOwnerKey } from "../lib/private-crypto";

const id = "9f2c4e7ab1d04c5e8a6f3b2d1c0e9f87";

test("fixed cross-runtime AAD and AES-GCM envelope vector", async () => {
  const aad = privateAad("letter key", 12, 34, id, 3);
  expect(new TextDecoder().decode(aad)).toBe('["legacylock-v2","letter key","12","34","9f2c4e7ab1d04c5e8a6f3b2d1c0e9f87","3"]');
  const key = new Uint8Array(Array.from({ length: 32 }, (_, i) => i));
  const plain = new Uint8Array(Array.from({ length: 32 }, (_, i) => 160 + i));
  const envelope = "AAECAwQFBgcICQoL56N0uGFAZLwl6D0gHUTWwjNnNYdEzunLgN5fPqHUvg3IaiseNjqAcZtHFzMafjVf";
  expect(await open(key, envelope, aad)).toEqual(plain);
  const imported = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(Array.from({ length: 12 }, (_, i) => i)), additionalData: aad }, imported, plain));
  expect(b64encode(new Uint8Array([...Array.from({ length: 12 }, (_, i) => i), ...ciphertext]))).toBe(envelope);
  const tampered = b64decode(envelope); tampered[20] ^= 1;
  await expect(open(key, b64encode(tampered), aad)).rejects.toThrow();
  await expect(open(key, envelope, privateAad("letter key", 12, 35, id, 3))).rejects.toThrow();
});

test("owner key, code, letter and rotation stay recipient-bound", async () => {
  const owner = crypto.getRandomValues(new Uint8Array(32));
  const material = await wrapOwnerKey(owner, "sample-vault-passphrase-123", 12);
  expect(await unwrapOwnerKey("sample-vault-passphrase-123", 12, material)).toEqual(owner);
  await expect(unwrapOwnerKey("wrong-vault-passphrase-123", 12, material)).rejects.toThrow();
  const created = await createPrivateCode(owner, 12, 34, "Anaya");
  const code = await parsePrivateCode(created.text);
  expect(await formatPrivateCode(code)).toBe(created.text);
  await checkPrivateCode(code, 12, 34, created.private_code_check);
  expect(await escrowedCode(owner, 12, 34, created.wrapped_private_code, "Anaya")).toEqual(code);
  await expect(escrowedCode(owner, 12, 34, created.wrapped_private_code, "Arjun")).rejects.toThrow();
  await expect(checkPrivateCode(code, 12, 35, created.private_code_check)).rejects.toThrow();
  await expect(parsePrivateCode(created.text.slice(0, -1) + (created.text.endsWith("a") ? "b" : "a"))).rejects.toThrow();
  const letter = { title: "For Anaya", text: "A private note", category: "personal", tags: [], saved_at: "2026-01-01T00:00:00Z" };
  const encrypted = await encryptPrivateLetter(code, 12, 34, id, 1, letter);
  expect(await decryptPrivateLetter(code, 12, 34, id, 1, encrypted.ciphertext, encrypted.wrapped_mek, encrypted.crypto_metadata)).toEqual(letter);
  await expect(decryptPrivateLetter(code, 12, 35, id, 1, encrypted.ciphertext, encrypted.wrapped_mek, encrypted.crypto_metadata)).rejects.toThrow();
  await expect(decryptPrivateLetter(code, 12, 34, "a".repeat(32), 1, encrypted.ciphertext, encrypted.wrapped_mek, encrypted.crypto_metadata)).rejects.toThrow();
  await expect(decryptPrivateLetter(code, 12, 34, id, 2, encrypted.ciphertext, encrypted.wrapped_mek, encrypted.crypto_metadata)).rejects.toThrow();
  const next = await parsePrivateCode((await createPrivateCode(owner, 12, 34, "Anaya")).text);
  const wrapped = await rewrapPrivateMek(code, next, 12, 34, id, 1, encrypted.wrapped_mek);
  expect(await decryptPrivateLetter(next, 12, 34, id, 1, encrypted.ciphertext, wrapped, encrypted.crypto_metadata)).toEqual(letter);
  await expect(decryptPrivateLetter(code, 12, 34, id, 1, encrypted.ciphertext, wrapped, encrypted.crypto_metadata)).rejects.toThrow();
});

test("locking during code creation never encrypts with a zeroed owner key", async () => {
  const passphrase = "lock-race-passphrase-123";
  const { material } = await createWrappedVmk(passphrase);
  const owner = crypto.getRandomValues(new Uint8Array(32));
  await session.unlockVault(passphrase, material, { vaultId: 12, material: await wrapOwnerKey(owner, passphrase, 12) });
  const pending = session.withOwnerKey(raw => createPrivateCode(raw, 12, 34, "Anaya"));
  session.lockVault();
  const created = await pending;
  await expect(escrowedCode(new Uint8Array(32), 12, 34, created.wrapped_private_code, "Anaya")).rejects.toThrow();
  const code = await escrowedCode(owner, 12, 34, created.wrapped_private_code, "Anaya");
  expect(await formatPrivateCode(code)).toBe(created.text);
  await expect(session.withOwnerKey(async () => true)).rejects.toThrow(/Unlock the owner key/);
});
