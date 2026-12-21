import { test, expect } from "./fixtures";
import { test as anonymous } from "@playwright/test";

test("Оформление следует системе и запоминает ручной выбор", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const root = page.locator("html");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Настройки").click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await button("Ирис").click();
  await button("Светлая").click();
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "light");
  await button("Настройки").click();
  await expect(button("Ирис")).toHaveAttribute("aria-pressed", "true");
  await button("Тёмная").click();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("slider")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Цвет акцента" }).getByRole("button")).toHaveCount(4);
  await expect(root).toHaveCSS("--hue", "265");
  await button("Сбросить").click();
  await expect(button("Океан")).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

anonymous("Тема доступна до входа и переживает повреждённую настройку", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("moneystat.appearance.v1", "{"));
  await page.goto("/");
  await page.getByText("Оформление", { exact: true }).first().click();
  await page.getByRole("button", { name: "Тёмная" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
});
