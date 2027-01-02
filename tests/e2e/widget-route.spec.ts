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

test("widget targets its own account and rejects stale links across profiles", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("moneystat.device-mode.v1", "1"));
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await click("Счета");
  await click("Новый счёт");
  await page.getByLabel("Название счёта").fill("Копилка");
  await click("Сохранить");
  await click("Обзор");
  const filter = page.getByLabel("Фильтр счетов");
  const id = await filter.locator("option").filter({ hasText: "Копилка" }).getAttribute("value");
  await filter.selectOption("all");
  const route = (profile: string, kind = "expense") => page.evaluate(async ({ id, profile, kind }) => {
    const path = "/src/widgetRoute.ts";
    const { publishWidgetRoute, widgetAccounts } = await import(path);
    publishWidgetRoute(kind, widgetAccounts.reference(profile, id));
  }, { id, profile, kind });
  await click("Счета");
  await route("device:v1", "overview");
  await expect(filter).toHaveValue(id!);
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.locator(".entry")).toHaveCount(0);
  await filter.selectOption("all");
  await route("device:v1");
  await expect(page.locator("dialog select").first()).toHaveValue(id!);
  await page.getByLabel("Сумма · RUB").fill("70");
  await click("Сохранить");
  await expect(filter).toHaveValue(id!);
  await expect(page.locator(".balance-card strong")).toContainText("70");
  await route("different");
  await expect(page.getByRole("alert")).toContainText("Счёт виджета недоступен");
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.locator(".entry")).toHaveCount(1);
});
