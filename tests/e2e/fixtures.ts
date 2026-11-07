import { test as base, expect } from "@playwright/test";

// Existing finance workflows run inside a signed-in, email-verified test profile.
export const test = base.extend<{ account: void }>({
  account: [async ({ page }, use) => {
    const user = { id: "finance-e2e", email: "finance@example.com", displayName: "Тест", emailVerified: true };
    await page.addInitScript((user) => {
      localStorage.setItem("moneystat.auth.v1", JSON.stringify({ server: "http://127.0.0.1:8080", token: "e".repeat(43), user, expiresAt: Date.now() + 86400000 }));
    }, user);
    await page.route("http://127.0.0.1:8080/v1/auth/me", (route) => route.fulfill({ json: { user }, headers: { "access-control-allow-origin": "*" } }));
    await use();
  }, { auto: true }],
});
export { expect };
