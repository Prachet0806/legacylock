import { expect, test, type Page } from "@playwright/test";
import { createWrappedVmk } from "../lib/crypto";

const PASSPHRASE = "maya-private-family-vault-passphrase-123";
const TITLE = "For Anaya only";
const BODY = "The blue folder is yours. Love, Maya.";
const SECOND_TITLE = "Another note for Anaya";
const SECOND_BODY = "The spare key is in the red box.";

test("Maya creates a personal code and letter; Anaya tests and reads it", async ({ page, browser }) => {
  test.setTimeout(90000);
  const { material } = await createWrappedVmk(PASSPHRASE);
  const state = {
    revision: 1,
    owner: null as null | { wrapped_owner_key: string; owner_key_crypto_version: 2; owner_key_kdf_algorithm: string; owner_key_kdf_salt: string; owner_key_kdf_parameters: { iterations: number } },
    code: null as null | { wrapped_private_code: string; private_code_check: string; code_revision: number },
    messages: [] as Array<Record<string, any>>,
    released: false,
    swapDetails: false,
    reportFails: false,
    requests: [] as string[],
    listedName: "Anaya",
    recordName: "Anaya",
    loseReply: false,
  };
  const materialResponse = () => ({ vault_id: 12, material_revision: state.revision,
    wrapped_vmk: material.wrapped_vmk_b64, vmk_crypto_version: 1,
    vmk_kdf_algorithm: "PBKDF2-SHA256", vmk_kdf_salt: material.vmk_kdf_salt_b64,
    vmk_kdf_parameters: material.vmk_kdf_parameters, private_authoring_enabled: true,
    wrapped_owner_key: state.owner?.wrapped_owner_key ?? null,
    owner_key_crypto_version: state.owner?.owner_key_crypto_version ?? null,
    owner_key_kdf_algorithm: state.owner?.owner_key_kdf_algorithm ?? null,
    owner_key_kdf_salt: state.owner?.owner_key_kdf_salt ?? null,
    owner_key_kdf_parameters: state.owner?.owner_key_kdf_parameters ?? null,
  });
  const person = () => ({ id: 34, name: state.listedName, email: "anaya@example.com", share_index: null,
    assignment_current: false, invitation_status: "accepted", private_code_revision: state.code?.code_revision ?? 0,
    private_code_tested_revision: 0, private_message_count: state.messages.length, created_at: new Date().toISOString() });
  async function mock(page: Page, principal: "owner" | "beneficiary" = "owner") {
    await page.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, "");
      const method = request.method();
      if (["POST", "PUT", "PATCH"].includes(method)) state.requests.push(request.postData() ?? "");
      let body: any = {};
      let code = 200;
      if (path === "/auth/me") {
        if (principal === "beneficiary") code = 401;
        else body = { id: 1, email: "maya@example.com" };
      }
      else if (path === "/vault/crypto-material") body = materialResponse();
      else if (path === "/vault/status") body = { status: state.released ? "triggered" : "active", armed: true, release_hold: false };
      else if (path === "/vault/readiness") body = { initialized: true, material_revision: state.revision, ceremony_status: "READY", threshold: 2, total: 3, quorum_assigned: true, eligible_assignments: 2 };
      else if (path === "/stats") body = { vault_status: state.released ? "triggered" : "active", message_count: state.messages.length, beneficiary_count: 1 };
      else if (path === "/heartbeat/checkin") body = { message: "ok" };
      else if (path === "/heartbeat") body = { armed: true, interval_days: 30, grace_days: 7, last_check_in: new Date().toISOString() };
      else if (path === "/beneficiaries") body = [person()];
      else if (path === "/vault/owner-key" && method === "PUT") {
        state.owner = request.postDataJSON(); state.revision++; body = { material_revision: state.revision };
      } else if (path === "/vault/private-codes/34" && method === "PUT") {
        const value = request.postDataJSON();
        state.code = { wrapped_private_code: value.wrapped_private_code, private_code_check: value.private_code_check, code_revision: (state.code?.code_revision ?? 0) + 1 };
        for (const m of state.messages) { m.wrapped_mek = value.rewrapped_meks[m.id].wrapped_mek; m.code_revision = state.code.code_revision; }
        body = { code_revision: state.code.code_revision };
        if (state.loseReply) code = 503;
      } else if (path === "/vault/private-codes/34") {
        body = { vault_id: 12, recipient_id: 34, recipient_name: state.recordName, material_revision: state.revision,
          code_revision: state.code?.code_revision ?? 0, wrapped_private_code: state.code?.wrapped_private_code ?? null,
          private_code_check: state.code?.private_code_check ?? null,
          messages: state.messages.map(m => ({ id: m.id, private_message_id: m.private_message_id, content_version: m.content_version, wrapped_mek: m.wrapped_mek, code_revision: m.code_revision })) };
      } else if (path === "/vault/private-messages" && method === "POST") {
        const value = request.postDataJSON();
        if (state.messages.some(m => m.private_message_id === value.private_message_id)) throw new Error("duplicate letter");
        const id = state.messages.length + 1;
        state.messages.push({ ...value, id, label: "Private letter", category: null, created_at: new Date().toISOString(), vault_id: 12 });
        body = { id };
        if (state.loseReply) code = 503;
      } else if (path === "/vault/messages") {
        body = state.messages.filter(m => url.searchParams.get("kind") === "private" ? m.crypto_version === 2 : m.crypto_version === 1).map(m => ({ id: m.id, label: m.label, category: m.category, created_at: m.created_at, crypto_version: m.crypto_version, recipient_id: m.recipient_id, private_message_id: m.private_message_id, content_version: m.content_version }));
      } else if (path.startsWith("/vault/messages/")) {
        const id = Number(path.split("/").at(-1));
        body = state.swapDetails && id === 1 ? { ...state.messages[1], id } : state.messages.find(m => m.id === id);
      }
      else if (path === "/access/status") body = { beneficiary_id: 34, vault_status: state.released ? "triggered" : "active", material_revision: state.revision, vault_name: "Family vault", owner_email: "maya@example.com", share_index: null, recovery_threshold: 2, recovery_total: 3 };
      else if (path === "/access/private-code-check") body = { vault_id: 12, recipient_id: 34, code_revision: state.code?.code_revision ?? 0, private_code_check: state.code?.private_code_check ?? null };
      else if (path === "/access/private-code-tested") {
        if (state.reportFails) code = 503;
        else body = { code_revision: state.code?.code_revision ?? 0 };
      }
      else if (path === "/access/messages" && state.released) body = state.messages.map(m => ({ id: m.id, label: "Private letter", category: null, created_at: m.created_at, crypto_version: 2, recipient_id: 34, private_message_id: m.private_message_id, content_version: m.content_version, code_revision: m.code_revision }));
      else if (path.startsWith("/access/messages/") && state.released) {
        const id = Number(path.split("/").at(-1));
        body = state.swapDetails && id === 1 ? { ...state.messages[1], id } : state.messages.find(m => m.id === id);
      }
      else code = 404;
      await route.fulfill({ status: code, contentType: "application/json", body: JSON.stringify(code === 200 ? body : { detail: "Not found" }) });
    });
  }
  await mock(page);
  await page.goto("/vault");
  await page.getByRole("button", { name: "Unlock vault", exact: true }).click();
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.getByRole("link", { name: /Private letters and recipient codes/ }).click();
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByLabel("Vault passphrase").fill("not-the-right-passphrase-1");
  await page.getByRole("button", { name: "Create private-letter key" }).click();
  await expect(page.getByText(/That passphrase did not unlock your vault/)).toBeVisible();
  expect(state.owner).toBeNull();
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Create private-letter key" }).click();
  await page.getByRole("link", { name: "Go to Vault" }).click();
  await page.getByRole("button", { name: "Unlock vault", exact: true }).click();
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await page.getByRole("link", { name: /Private letters and recipient codes/ }).click();
  await page.getByLabel("Recipient").selectOption("34");
  await page.getByRole("button", { name: "Create personal code" }).click();
  const codeText = await page.locator("p.font-mono").textContent();
  expect(codeText).toMatch(/^LLP1-/);
  await page.getByLabel("Title").fill(TITLE);
  await page.getByRole("textbox", { name: "Letter", exact: true }).fill(BODY);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Encrypt and save" }).click();
  await expect(page.getByText("Private letter #1")).toBeVisible();
  await page.getByLabel("Title").fill(SECOND_TITLE);
  await page.getByRole("textbox", { name: "Letter", exact: true }).fill(SECOND_BODY);
  await page.getByRole("button", { name: "Encrypt and save" }).click();
  await expect(page.getByText("Private letter #2")).toBeVisible();
  state.swapDetails = true;
  await page.getByRole("listitem").filter({ hasText: "Private letter #1" }).getByRole("button", { name: "Read" }).click();
  await expect(page.getByText("Wrong private letter")).toBeVisible();
  await expect(page.getByRole("heading", { name: SECOND_TITLE })).toHaveCount(0);
  state.swapDetails = false;
  expect(JSON.stringify(state.messages)).not.toContain(TITLE);
  expect(JSON.stringify(state.messages)).not.toContain(BODY);

  // A reply lost on the way back must not duplicate a letter or leave a dead code on screen.
  page.on("dialog", dialog => dialog.accept());
  state.loseReply = true;
  await page.getByLabel("Title").fill("Third");
  await page.getByRole("textbox", { name: "Letter", exact: true }).fill("First wording");
  await page.getByRole("button", { name: "Encrypt and save" }).click();
  await expect(page.getByText(/This letter was already saved/)).toBeVisible();
  expect(state.messages).toHaveLength(3);
  await page.getByRole("button", { name: "Cancel edit" }).click();
  await page.getByRole("button", { name: /Replace code/ }).click();
  await expect(page.getByText(/The code was changed, but the reply was lost/)).toBeVisible();
  state.loseReply = false;
  await page.getByRole("button", { name: "Show current code" }).click();
  const newCode = (await page.locator("p.font-mono").textContent())!;
  expect(newCode).not.toBe(codeText);

  const reopen = async () => {
    await page.getByRole("link", { name: /Shared messages/ }).click();
    await page.getByRole("link", { name: /Private letters and recipient codes/ }).click();
    await page.getByLabel("Recipient").selectOption("34");
  };
  // The server shows one name in the list and another with the code.
  state.listedName = "Arjun";
  await reopen();
  await expect(page.getByText(/name does not match the list/)).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveCount(0);
  // Both names changed after release: Maya confirms on screen, and nothing is sent.
  state.listedName = state.recordName = "Anaya Smith";
  state.released = true;
  await reopen();
  await expect(page.getByRole("button", { name: "Show current code" })).toHaveCount(0);
  const sent = state.requests.length;
  await page.getByRole("button", { name: "Confirm name change" }).click();
  await page.getByRole("button", { name: "Show current code" }).click();
  await expect(page.locator("p.font-mono")).toHaveText(newCode);
  await page.getByRole("listitem").filter({ hasText: "Private letter #1" }).getByRole("button", { name: "Read" }).click();
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
  expect(state.requests).toHaveLength(sent);
  state.released = false;
  await page.goto("/home");
  await page.getByRole("main").getByRole("button", { name: "Check in now" }).click();
  await expect(page.getByText("Anaya Smith: anaya@example.com")).toBeVisible();
  await page.getByRole("button", { name: "Yes, they all work" }).click();
  await expect(page.getByText("Do these email addresses still work?")).toHaveCount(0);

  const recipient = await browser.newPage();
  await mock(recipient, "beneficiary");
  await recipient.goto("/recovery/private");
  await recipient.getByLabel("Private code").fill(codeText!); // replaced above
  await recipient.getByRole("button", { name: "Test code" }).click();
  await expect(recipient.getByText(/This code does not open your letters/)).toBeVisible();
  await recipient.getByLabel("Private code").fill(newCode);
  await recipient.getByRole("button", { name: "Test code" }).click();
  await expect(recipient.getByText("Code works. Keep it somewhere safe.")).toBeVisible();
  await expect(recipient.getByText(/Private letters appear here after release/)).toBeVisible();
  state.released = true;
  state.reportFails = true;
  await recipient.reload();
  await recipient.getByLabel("Private code").fill(newCode);
  await recipient.getByRole("button", { name: "Test code" }).click();
  await expect(recipient.getByRole("button", { name: "Retry report" })).toBeVisible();
  state.swapDetails = true;
  await recipient.getByRole("listitem").filter({ hasText: "Private letter #1" }).getByRole("button", { name: "Read" }).click();
  await expect(recipient.getByText("This letter is not for you")).toBeVisible();
  state.swapDetails = false;
  await recipient.getByRole("listitem").filter({ hasText: "Private letter #1" }).getByRole("button", { name: "Read" }).click();
  await expect(recipient.getByRole("heading", { name: TITLE })).toBeVisible();
  await expect(recipient.getByText(BODY)).toBeVisible();
  state.reportFails = false;
  await recipient.getByRole("button", { name: "Retry report" }).click();
  await expect(recipient.getByRole("button", { name: "Retry report" })).toHaveCount(0);

  await recipient.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.decrypt.bind(subtle);
    Object.defineProperty(subtle, "decrypt", { configurable: true, value: async (algorithm: AlgorithmIdentifier, key: CryptoKey, data: BufferSource) => {
      const result = await original(algorithm, key, data);
      (window as any).__decryptReached = true;
      await new Promise<void>(resolve => { (window as any).__resumeDecrypt = resolve; });
      return result;
    } });
  });
  await recipient.getByRole("listitem").filter({ hasText: "Private letter #1" }).getByRole("button", { name: "Read" }).click();
  await recipient.waitForFunction(() => (window as any).__decryptReached === true);
  await recipient.getByRole("button", { name: "Lock private letters" }).click();
  await recipient.evaluate(() => (window as any).__resumeDecrypt());
  await recipient.waitForTimeout(150);
  await expect(recipient.getByRole("heading", { name: TITLE })).toHaveCount(0);
  for (const raw of state.requests) {
    expect(raw).not.toContain(PASSPHRASE);
    expect(raw).not.toContain(TITLE);
    expect(raw).not.toContain(BODY);
    expect(raw).not.toContain(SECOND_TITLE);
    expect(raw).not.toContain(SECOND_BODY);
    expect(raw).not.toContain(codeText!);
    expect(raw).not.toContain(newCode);
  }
  await recipient.close();
});
