import { defineConfig } from "@playwright/test";

// Pure WebCrypto tests need no Next.js or API server.
export default defineConfig({
  testDir: "./tests",
  testMatch: ["crypto.spec.ts", "private-crypto.spec.ts", "shamir_k_of_n.spec.ts"],
  workers: 1,
});
