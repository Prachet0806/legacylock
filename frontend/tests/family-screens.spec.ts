import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { encryptMessage, generateVMK } from "../lib/crypto";
import { newRecoveryGeneration, splitVMK } from "../lib/shamir";

const OWNER = "maya@example.com";

async function mockFamily(page: Page, status: object, more: Record<string, unknown> = {}) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api", "");
    const responses: Record<string, unknown> = {
      "/access/status": {
        beneficiary_id: 7, material_revision: 1, vault_name: "Primary Vault", owner_email: OWNER,
        share_index: 1, recovery_threshold: 2, recovery_total: 3, ...status,
      },
      ...more,
    };
    const found = path in responses;
    await route.fulfill({ status: found ? 200 : 404, contentType: "application/json", body: JSON.stringify(found ? responses[path] : { detail: "Not found" }) });
  });
}

test("an invitation says who sent it, and an expired one says what to do", async ({ page }) => {
  await mockFamily(page, {}, { "/access/invitation/status": { owner_email: OWNER, invitation_status: "sent", is_expired: false } });
  await page.goto("/access/invite#token=synthetic-invitation-token");
  await expect(page.getByText(`${OWNER} added you as a trusted person in LegacyLock.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept invitation" })).toBeEnabled();

  await page.unrouteAll();
  await mockFamily(page, {}, { "/access/invitation/status": { owner_email: OWNER, invitation_status: "sent", is_expired: true } });
  await page.goto("/access/invite#token=another-invitation-token");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(`has expired. Ask ${OWNER}`);
  await expect(page.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
});

test("before release, a trusted person is told there is nothing to do", async ({ page }) => {
  await mockFamily(page, { vault_status: "active" });
  await page.goto("/recovery");
  await expect(page.getByRole("heading", { name: "You're all set" })).toBeVisible();
  await expect(page.getByText("You hold recovery share 1 of 3.")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(/testing|trigger|Checking|Primary Vault/i);

  await page.unrouteAll();
  await mockFamily(page, { vault_status: "grace" });
  await page.reload();
  await expect(page.getByText(`${OWNER} has missed a check-in.`)).toBeVisible();
});

test("a released letter can be read, printed and saved", async ({ page }) => {
  const vmk = generateVMK();
  const generation = newRecoveryGeneration();
  const shares = splitVMK(vmk, 2, 3, generation);
  const letter = "Dear Anaya,\n\nThe house papers are in the blue folder.\n\nLove, Mum";
  const sealed = await encryptMessage(letter, vmk);
  const meta = { id: 5, label: "A letter for Anaya", category: "online_accounts", created_at: new Date().toISOString() };
  await page.addInitScript(() => { window.print = () => {}; });
  await mockFamily(page, { vault_status: "triggered", recovery_generation: generation }, {
    "/access/messages": [meta],
    "/access/messages/5": {
      ...meta, ciphertext: sealed.ciphertext_b64, wrapped_mek: sealed.wrapped_mek_b64,
      crypto_metadata: { iv: sealed.iv_b64 }, crypto_version: sealed.v,
    },
  });
  await page.goto("/recovery");
  await expect(page.getByRole("heading", { name: `The vault of ${OWNER} is open to you` })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Share 1").fill(shares[0]);
  await page.getByLabel("Share 2").fill(shares[0]);
  await page.getByRole("button", { name: "Open the messages" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("same share twice");
  await page.getByLabel("Share 2").fill(shares[2]);
  await page.getByRole("button", { name: "Open the messages" }).click();
  await expect(page.getByText("Online accounts")).toBeVisible();
  await page.getByRole("button", { name: "Read A letter for Anaya" }).click();
  const heading = page.getByRole("heading", { name: "A letter for Anaya" });
  await expect(heading).toBeFocused();
  const text = page.getByText("Dear Anaya,");
  await expect(text).toHaveCSS("white-space", /pre-wrap|collapse|preserve/);
  expect(await text.evaluate((el) => getComputedStyle(el).fontFamily)).not.toMatch(/mono/i);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save as a file" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("A letter for Anaya.txt");
  expect(await readFile((await file.path())!, "utf8")).toBe(letter);

  await page.getByRole("button", { name: "Print" }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-sheet")).toContainText("The house papers are in the blue folder.");
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
});
