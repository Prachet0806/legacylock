import { expect, test, type Page } from "@playwright/test";

/** Records every API request that leaves the browser. The demo must make none. */
async function watchApi(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route("**/api/**", async (route) => {
    sent.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.fulfill({ status: 401, contentType: "application/json", body: '{"detail":"Not authenticated"}' });
  });
  return sent;
}

async function openDemo(page: Page): Promise<string[]> {
  const sent = await watchApi(page);
  await page.goto("/");
  await expect.poll(() => sent.length).toBeGreaterThan(1); // the sign-in page looks for a session, then a refresh
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page.getByRole("heading", { name: "Your vault is ready" })).toBeVisible();
  await expect(page.getByRole("note", { name: "Demo" })).toBeVisible();
  await expect(page.getByText("Background checks")).toHaveCount(0); // no scheduler runs in the demo
  sent.length = 0;
  return sent;
}
const nav = (page: Page, name: string) => page.getByRole("link", { name, exact: true }).first().click();

test("one click opens a working sample vault that never calls the server", async ({ page }) => {
  const sent = await openDemo(page);

  await nav(page, "Vault");
  await expect(page.getByText("4 loaded messages")).toBeVisible();
  await page.getByRole("button", { name: "Open →" }).last().click();
  await page.getByRole("button", { name: /reveal|decrypt|show/i }).click();
  await expect(page.getByText("The deed and the insurance policy")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "New secret" }).click();
  await page.getByLabel("Title").fill("Demo note");
  await page.locator("textarea").fill("Written in the demo");
  await page.getByRole("button", { name: /encrypt|save/i }).last().click();
  await expect(page.getByText("5 loaded messages")).toBeVisible();

  // The passphrase shown in the banner opens the vault again after a lock.
  await page.getByRole("button", { name: "Lock vault" }).click();
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await page.getByLabel("Vault passphrase").fill(await page.getByRole("note").locator("code").innerText());
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByText("5 loaded messages")).toBeVisible();

  await nav(page, "People");
  await expect(page.getByText("3 of 3 current shares assigned")).toBeVisible();
  await page.getByRole("button", { name: "Add person" }).click();
  await page.getByLabel("Name").fill("Mei Tanaka");
  await page.getByLabel("Email").fill("mei@example.com");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("mei@example.com")).toBeVisible();

  await nav(page, "Heartbeat");
  await expect(page.getByText("You have 28 days left.")).toBeVisible();
  await page.getByRole("button", { name: "Check in now" }).click();
  await expect(page.getByText("You have 30 days left.")).toBeVisible();
  await page.getByRole("button", { name: "Trigger vault…" }).click();
  await page.getByLabel("Login password").fill("anything");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Trigger now" }).click();
  await expect(page.getByRole("heading", { name: "Your vault is released" })).toBeVisible();

  expect(sent).toEqual([]);
});

test("new recovery shares made in the demo pass the recovery drill", async ({ page }) => {
  const sent = await openDemo(page);
  await nav(page, "Settings");
  await page.getByRole("link", { name: "Create a new recovery distribution" }).click();
  await page.getByRole("button", { name: "Generate fresh shares" }).click();
  const shares = await page.locator("#app-content code").allInnerTexts();
  expect(shares).toHaveLength(3);
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "Finalize distribution" }).click();
  await page.getByRole("link", { name: "Unlock the vault first" }).click();
  await page.getByRole("button", { name: "Unlock vault" }).click();
  await page.getByLabel("Vault passphrase").fill(await page.getByRole("note").locator("code").innerText());
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByText("4 loaded messages")).toBeVisible();

  await nav(page, "Recovery readiness");
  await page.getByLabel("Share 1").fill(shares[0]);
  await page.getByLabel("Share 2").fill(shares[2]);
  await page.getByRole("button", { name: "Verify and record drill" }).click();
  await expect(page.getByText("Last owner-reported drill")).toBeVisible();
  expect(sent).toEqual([]);
});

for (const way of ["Leave demo", "Log out"]) {
  test(`"${way}" ends the demo, so the sign-in form reaches the real server`, async ({ page }) => {
    const sent = await openDemo(page);
    await page.getByRole(way === "Log out" ? "button" : "link", { name: way }).first().click();
    await expect(page.getByRole("heading", { name: "Sign in to your vault" })).toBeVisible();
    await expect.poll(() => sent).toContain("GET /api/auth/me");
    expect(sent).not.toContain("POST /api/auth/logout"); // a real session in this browser must survive
    await page.getByLabel("Email").fill("owner@example.com");
    await page.getByLabel("Password", { exact: true }).fill("not-a-real-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect.poll(() => sent).toContain("POST /api/auth/login");
  });
}

test("the demo does not lock or sign out a real vault in another tab", async ({ page, context }) => {
  const other = await context.newPage();
  await watchApi(other);
  await other.goto("/register");
  await other.evaluate(() => {
    const seen: unknown[] = [];
    (window as unknown as { seen: unknown[] }).seen = seen;
    new BroadcastChannel("legacylock-session").addEventListener("message", (e) => seen.push(e.data));
  });
  await openDemo(page);
  const before = await other.evaluate(() => (window as unknown as { seen: unknown[] }).seen.length);
  await page.getByRole("button", { name: "Log out" }).first().click();
  await expect(page.getByRole("heading", { name: "Sign in to your vault" })).toBeVisible();
  // A real identity change right after is delivered in order, so nothing earlier can still be on its way.
  await page.evaluate(() => new BroadcastChannel("legacylock-session").postMessage("marker"));
  await expect.poll(() => other.evaluate(() => (window as unknown as { seen: unknown[] }).seen.at(-1))).toBe("marker");
  expect(await other.evaluate(() => (window as unknown as { seen: unknown[] }).seen)).toHaveLength(before + 1);
});
