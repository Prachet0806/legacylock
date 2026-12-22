import { expect, test } from "@playwright/test";

test("an armed vault that cannot release says so, and a refused schedule shows why", async ({ page }) => {
  let drill: object | null = null;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/heartbeat" && route.request().method() === "PUT") {
      await route.fulfill({ status: 409, contentType: "application/json", body: '{"detail":"Check in first."}' });
      return;
    }
    const responses: Record<string, object> = {
      "/api/auth/me": { id: 1, email: "owner@example.com" },
      "/api/vault/crypto-material": { material_revision: 1, wrapped_vmk: "x" },
      "/api/vault/status": { status: "active", armed: true, release_hold: false },
      "/api/vault/readiness": {
        initialized: true, material_revision: 1, ceremony_status: "READY", quorum_assigned: true,
        owner_reported_drill: drill, threshold: 2, total: 3, eligible_assignments: 2,
      },
      "/api/heartbeat": { armed: true, last_check_in: new Date().toISOString(), interval_days: 30, grace_days: 7 },
      "/api/stats": { vault_status: "active", message_count: 1, beneficiary_count: 2 },
      "/api/scheduler-health": { status: "ok" },
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(responses[path] ?? {}) });
  });

  const blocked = page.getByRole("heading", { name: "Automatic release is blocked" });
  await page.goto("/home");
  await expect(blocked).toBeVisible();
  await page.goto("/heartbeat");
  await expect(blocked).toBeVisible();
  await page.getByRole("button", { name: "Edit schedule" }).click();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText("Check in first.")).toBeVisible();

  drill = { reported_at: new Date().toISOString() };
  await page.reload();
  await expect(page.getByRole("button", { name: "Check in now" })).toBeVisible();
  await expect(blocked).toHaveCount(0);
});

test("forgotten login password: request a link, then set a new password", async ({ page }) => {
  const sent: Array<[string, unknown]> = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith("/api/auth/password-reset/")) {
      await route.fulfill({ status: 401, contentType: "application/json", body: '{"detail":"Not authenticated"}' });
      return;
    }
    sent.push([path, route.request().postDataJSON()]);
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"message":"ok"}' });
  });

  await page.goto("/");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.getByLabel("Account email").fill("owner@example.com");
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByRole("status")).toContainText("If the account exists");

  await page.goto("/reset-password#token=synthetic-reset-token");
  await page.getByLabel("New password", { exact: true }).fill("BrandNewPass123!");
  await page.getByLabel("Confirm new password").fill("different-password");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByText("Passwords do not match.")).toBeVisible();
  await page.getByLabel("Confirm new password").fill("BrandNewPass123!");
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page.getByRole("status")).toContainText("Password changed");
  expect(sent).toEqual([
    ["/api/auth/password-reset/request", { email: "owner@example.com" }],
    ["/api/auth/password-reset/confirm", { token: "synthetic-reset-token", password: "BrandNewPass123!" }],
  ]);
});
