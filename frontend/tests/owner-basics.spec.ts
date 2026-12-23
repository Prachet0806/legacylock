import { expect, test, type Page } from "@playwright/test";
import { passphraseStrength } from "../lib/passphrase";
import { parseShare } from "../lib/shamir";

const PASSPHRASE = "owner-basics-passphrase-1234";
const DAY = 86_400_000;

/** A small stateful stand-in for the API, so each test can put the vault in the state it needs. */
async function mockApi(page: Page, state: Record<string, any> = {}) {
  const api: Record<string, any> = {
    material: { material_revision: 0, wrapped_vmk: null }, status: "active", armed: true, release_at: null,
    lastCheckIn: new Date().toISOString(), messages: [], people: [], fail: "", sent: [], ...state,
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api", "");
    const method = route.request().method();
    const data = method === "GET" ? null : route.request().postDataJSON();
    if (data) api.sent.push({ method, path, data });
    let body: unknown = {};
    if (api.fail && path === api.fail) {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      return;
    }
    if (path === "/auth/me") body = { id: 1, email: "owner@example.com" };
    else if (path === "/vault/crypto-material") body = api.material;
    else if (path === "/vault/recovery-ceremony") {
      api.material = { ...data.initial_material, material_revision: 1 };
      body = { ceremony_id: 7 };
    } else if (path === "/vault/readiness") body = {
      initialized: true, material_revision: api.material.material_revision, ceremony_status: "READY", quorum_assigned: true,
      owner_reported_drill: { reported_at: new Date().toISOString() }, threshold: 2, total: 3, eligible_assignments: 2,
      ...api.readiness,
    };
    else if (path === "/vault/status") body = { status: api.status, armed: api.armed, release_hold: false };
    else if (path === "/heartbeat") body = {
      armed: api.armed, last_check_in: api.lastCheckIn, interval_days: 30, grace_days: 7, release_at: api.release_at,
    };
    else if (path === "/heartbeat/checkin") {
      Object.assign(api, { armed: true, status: "active", release_at: null, lastCheckIn: new Date().toISOString() });
    } else if (path === "/stats") body = { vault_status: api.status, message_count: 1, beneficiary_count: 2, ...api.stats };
    else if (path === "/vault/recovery-policy") body = { recovery_threshold: 2, recovery_total: 3 };
    else if (path === "/beneficiaries") body = api.people;
    else if (path === "/vault/messages" && method === "POST") api.messages.push({ id: 5, created_at: new Date().toISOString(), crypto_version: 1, ...data });
    else if (path === "/vault/messages") body = api.messages;
    else if (path === "/vault/messages/5" && method === "PUT") Object.assign(api.messages[0], data);
    else if (path === "/vault/messages/5") body = api.messages[0];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return api;
}

async function createShares(page: Page) {
  await page.goto("/vault/setup");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("nobody can reset it")).toBeVisible();
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByLabel("Confirm passphrase").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Generate vault key" }).click();
  await expect(page.getByTestId("share-1")).toBeVisible();
}

async function setHidden(page: Page, hidden: boolean) {
  await page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("dialogs keep the cursor in the field while typing", async ({ page }) => {
  const api = await mockApi(page, { material: { material_revision: 1, wrapped_vmk: "x" } });
  await page.goto("/heartbeat");
  await page.getByRole("button", { name: "Trigger vault…" }).click();
  await expect(page.getByText("This cannot be undone.")).toBeVisible();
  await page.getByLabel("Login password").pressSequentially("OwnerPassword123");
  await expect(page.getByLabel("Login password")).toHaveValue("OwnerPassword123");
  api.fail = "/vault/trigger";
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Trigger now" }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("Request failed (500)");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/settings");
  await page.getByRole("button", { name: /^Delete/ }).click();
  await page.getByLabel("Type WIPE to confirm").pressSequentially("WIPE");
  await expect(page.getByLabel("Type WIPE to confirm")).toHaveValue("WIPE");
});

test("a missed check-in shows the release date, and checking in updates the page and the header", async ({ page }) => {
  const releaseAt = new Date(Date.now() + 5 * DAY);
  await mockApi(page, {
    material: { material_revision: 1, wrapped_vmk: "x" }, status: "grace",
    lastCheckIn: new Date(Date.now() - 32 * DAY).toISOString(), release_at: releaseAt.toISOString(),
  });
  const date = await page.evaluate((ms) => {
    const at = new Date(ms);
    const year = at.getFullYear() === new Date().getFullYear() ? undefined : "numeric" as const;
    return at.toLocaleDateString(undefined, { day: "numeric", month: "long", year });
  }, releaseAt.getTime());
  for (const path of ["/heartbeat", "/home"]) {
    await page.goto(path);
    await expect(page.getByText(`Your vault releases on ${date}`, { exact: true })).toBeVisible();
    await expect(page.getByText(/in 5 days, unless you check in first/)).toBeVisible();
  }
  await page.getByRole("banner").getByRole("button", { name: "Check in" }).click();
  await expect(page.getByText(/^Your vault releases on/)).toHaveCount(0);
  await expect(page.getByText(/^Check in by/)).toBeVisible();
});

test("the first check-in turns the schedule on without a reload", async ({ page }) => {
  await mockApi(page, { material: { material_revision: 1, wrapped_vmk: "x" }, armed: false, lastCheckIn: null });
  await page.goto("/home");
  await expect(page.getByText("Not armed yet")).toBeVisible();
  await page.getByRole("button", { name: "Check in now" }).click();
  await expect(page.getByText(/^Check in by/)).toBeVisible();
  await expect(page.getByText("Not armed yet")).toHaveCount(0);
  await expect(page.getByRole("banner").getByText("ACTIVE")).toBeVisible();
});

test("new shares survive a long absence, and leaving asks first", async ({ page }) => {
  await page.clock.install();
  await mockApi(page);
  await createShares(page);
  const share = await page.getByTestId("share-1").textContent();
  await setHidden(page, true);
  await page.clock.fastForward("40:00");
  await setHidden(page, false);
  await expect(page.getByTestId("share-1")).toHaveText(share!);

  const asked: string[] = [];
  page.on("dialog", async (dialog) => { asked.push(dialog.type()); await dialog.dismiss(); });
  await page.getByRole("link", { name: "People" }).first().click();
  expect(asked).toEqual(["confirm"]);
  await expect(page.getByTestId("share-1")).toHaveText(share!);
  await page.evaluate(() => { window.location.reload(); }).catch(() => {});
  await expect.poll(() => asked).toEqual(["confirm", "beforeunload"]);
  await expect(page.getByTestId("share-1")).toHaveText(share!);

  await setHidden(page, true);
  await page.clock.fastForward("01:01:00");
  await setHidden(page, false);
  await expect(page.getByRole("alert").filter({ hasText: "Your recovery shares were cleared" })).toBeVisible();
});

test("wrong passphrase is explained; a message can be saved, corrected and read back", async ({ page }) => {
  const api = await mockApi(page);
  await createShares(page);
  for (const index of [1, 2, 3]) {
    await page.getByRole("button", { name: `Go to share ${index}`, exact: true }).click();
    await page.getByRole("button", { name: "I've stored this safely", exact: true }).click();
  }
  await page.getByRole("button", { name: "Complete setup" }).click();
  await page.getByRole("button", { name: "Unlock vault", exact: true }).click();
  await page.getByLabel("Vault passphrase").fill("not-the-passphrase");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("did not unlock your vault");

  api.fail = "/vault/messages";
  await page.getByLabel("Vault passphrase").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByText("Your messages could not be loaded")).toBeVisible();
  await expect(page.getByText("No secrets yet")).toHaveCount(0);
  api.fail = "";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No secrets yet")).toBeVisible();

  await page.getByRole("button", { name: "New secret" }).click();
  await page.getByLabel("Title").fill("Bank");
  await page.getByLabel("Category").selectOption("financial");
  await page.getByLabel("Secret text").fill("First text");
  await page.getByRole("button", { name: "Encrypt and save" }).click();
  await page.getByRole("button", { name: "Open →" }).click();
  await page.getByRole("button", { name: "Reveal secret" }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Category")).toHaveValue("financial");
  await expect(page.getByLabel("Secret text")).toHaveValue("First text");
  await page.getByLabel("Secret text").fill("Corrected text");
  await page.getByRole("button", { name: "Encrypt and save changes" }).click();
  await page.getByRole("button", { name: "Open →" }).click();
  await page.getByRole("button", { name: "Reveal secret" }).click();
  await expect(page.getByRole("dialog")).toContainText("Corrected text");
  expect(api.messages).toHaveLength(1);
  expect(JSON.stringify(api.sent)).not.toMatch(/First text|Corrected text/);
});

test("people: a failed load is not an empty list, and an email can be corrected", async ({ page }) => {
  const api = await mockApi(page, {
    material: { material_revision: 1, wrapped_vmk: "x" }, fail: "/beneficiaries",
    people: [{ id: 3, name: "Anaya", email: "anya@example.com", share_index: 1, assignment_current: true, invitation_status: "accepted" }],
  });
  await page.goto("/beneficiaries");
  await expect(page.getByText("Your trusted people could not be loaded")).toBeVisible();
  await expect(page.getByText("No trusted people yet")).toHaveCount(0);
  api.fail = "";
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Manage" }).click();
  await page.getByRole("button", { name: "Edit Anaya" }).click();
  await page.getByLabel("Email").fill("anaya@example.com");
  await expect(page.getByText("run the recovery drill again")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(api.sent).toContainEqual({ method: "PUT", path: "/beneficiaries/3", data: { name: "Anaya", email: "anaya@example.com" } });
});

test("home leads through setup one step at a time", async ({ page }) => {
  const api = await mockApi(page, {
    material: { material_revision: 1, wrapped_vmk: "x" }, armed: false, lastCheckIn: null,
    readiness: { quorum_assigned: false, owner_reported_drill: null, eligible_assignments: 1 }, stats: { message_count: 1, beneficiary_count: 1 },
  });
  await page.goto("/home");
  const path = page.getByRole("region", { name: "Get your vault ready" });
  await expect(path).toContainText("2 of 6 steps done");
  await expect(path.locator('[aria-current="step"]')).toContainText("Add the people you trust");
  api.stats.beneficiary_count = 2;
  await page.reload();
  await expect(path.locator('[aria-current="step"]')).toContainText("1 of 2 needed have accepted");
  await path.locator('[aria-current="step"]').click();
  await expect(page).toHaveURL(/\/beneficiaries$/);
  api.readiness = {};
  Object.assign(api, { armed: true, lastCheckIn: new Date().toISOString() });
  await page.goto("/home");
  await expect(page.getByRole("heading", { name: "Your vault is ready" })).toBeVisible();
});

test("a printed share sheet has one share and a name that is never sent", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { document.documentElement.dataset.printed = "yes"; }; });
  const api = await mockApi(page);
  await createShares(page);
  const share = (await page.getByTestId("share-1").textContent())!;
  await page.getByLabel("Who is share 1 for?").fill("Anaya Rao");
  await page.getByRole("button", { name: "Print sheet" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-printed", "yes");
  await expect(page.locator(".print-sheet")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".print-sheet")).toBeVisible();
  await expect(page.locator(".print-sheet")).toContainText("For: Anaya Rao");
  const printed = (await page.locator(".print-sheet code").textContent())!;
  expect(printed).toMatch(/^LLS1 \S{4} /);
  expect(parseShare(printed)).toEqual(parseShare(share));
  await expect(page.getByRole("button", { name: "Print sheet" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".print-sheet")).toHaveCount(0);
  await page.getByRole("button", { name: "Go to share 2" }).click();
  await expect(page.getByLabel("Who is share 2 for?")).toHaveValue("");
  expect(JSON.stringify(api.sent)).not.toMatch(/Anaya|LLS1-/);
});

test("passphrase strength is honest, and the passphrase can be shown", async ({ page }) => {
  for (const weak of ["Password1234", "P@ssw0rd1234", "aaaaaaaaaaaaaaaa", "abcdefghijkl", "Qwerty123456"]) {
    expect(passphraseStrength(weak).label, weak).toMatch(/^Weak/);
  }
  for (const strong of ["copper lantern river biscuit", "kX9$fQ2!vLp7mZ4w"]) {
    expect(passphraseStrength(strong).label, strong).toBe("Strong");
  }
  await mockApi(page);
  await page.goto("/vault/setup");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Vault passphrase").fill("Password1234");
  await expect(page.getByText(/^Weak/)).toBeVisible();
  await expect(page.getByLabel("Vault passphrase")).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show what you typed" }).first().click();
  await expect(page.getByLabel("Vault passphrase")).toHaveAttribute("type", "text");
});

test("errors stay until dismissed, accepted people cannot be invited, and the red button is readable", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("legacylock-theme", "light"));
  const person = { email: "a@example.com", share_index: 1, assignment_current: true };
  await mockApi(page, {
    material: { material_revision: 1, wrapped_vmk: "x" }, fail: "/beneficiaries/4/invite",
    people: [{ id: 3, name: "Anaya", ...person, invitation_status: "accepted" }, { id: 4, name: "Arjun", ...person, invitation_status: "sent" }],
  });
  await page.clock.install();
  await page.goto("/beneficiaries");
  await expect(page.getByRole("button", { name: "Manage" })).toHaveCount(2);
  for (const button of await page.getByRole("button", { name: "Manage" }).all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await button.click();
  }
  await expect(page.getByRole("button", { name: "Invite" })).toHaveCount(1);
  await page.getByRole("button", { name: "Invite again" }).click();
  const error = page.getByRole("alert").filter({ hasText: "Request failed (500)" });
  await expect(error).toBeVisible();
  await page.clock.fastForward("01:00");
  await expect(error).toBeVisible();
  await error.getByRole("button", { name: "Dismiss" }).click();
  await expect(error).toHaveCount(0);

  await page.goto("/heartbeat");
  const ratio = await page.getByRole("button", { name: "Trigger vault…" }).evaluate((button) => {
    const light = (color: string) => {
      const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const style = getComputedStyle(button);
    const [hi, lo] = [light(style.color), light(style.backgroundColor)].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });
  expect(ratio).toBeGreaterThan(4.5);
});

test("a trusted person can reach their sign-in from the first page", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Did someone add you as a trusted person?").getByRole("link").click();
  await expect(page).toHaveURL(/\/access\/login$/);
  await page.getByRole("link", { name: "Sign in as an owner" }).click();
  await expect(page).toHaveURL(/\/$/);
});
