import { test, expect } from "@playwright/test";

// Browser test drives the same inbox as the native bridge. Actual widget and URL
// delivery still need a signed iPhone test.
test("widget routes open the regular editor; draft is preserved and saving is explicit", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("moneystat.device-mode.v1", "1"));
  const route = async (kind: "income" | "expense") => {
    await page.evaluate(async (kind) => {
      const modulePath = "/src/widgetRoute.ts";
      const { publishWidgetRoute } = await import(modulePath);
      publishWidgetRoute(kind);
    }, kind);
  };
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Доход", exact: true })).toBeVisible();
  await route("income");
  await expect(page.getByRole("heading", { name: "Новый доход" })).toBeVisible();
  await page.getByLabel("Сумма · RUB").fill("100");
  await route("expense");
  await expect(page.getByLabel("Сумма · RUB")).toHaveValue("100");
  await expect(page.getByRole("heading", { name: "Новый доход" })).toBeVisible();
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Новый расход" })).toBeVisible();
  await expect(page.getByLabel("Сумма · RUB")).toHaveValue("");
  await page.getByLabel("Сумма · RUB").fill("25");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.locator(".entry")).toHaveCount(2);
  await route("expense");
  await expect(page.getByRole("heading", { name: "Новый расход" })).toBeVisible();
  await page.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.locator(".entry")).toHaveCount(2);
  await page.reload();
  await expect(page.locator(".entry")).toHaveCount(2);
  await expect(page.locator("dialog")).toHaveCount(0);
});
