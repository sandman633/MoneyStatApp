import { test, expect } from "./fixtures";
import { initialState } from "../../src/model";

test("группировка истории, даты операций, переход к счёту и быстрый ввод", async ({ page }) => {
  const state = initialState();
  state.accounts.push({ id: "second", name: "Карта", currency: "RUB", opening: 0 });
  const food = state.categories.find((c) => c.name === "Еда")!.id;
  const salary = state.categories.find((c) => c.name === "Зарплата")!.id;
  state.entries = [
    { id: "food-1", kind: "expense", accountId: "second", categoryId: food, date: "2026-10-04", amount: 10000, note: "Обед" },
    { id: "food-2", kind: "expense", accountId: "second", categoryId: food, date: "2026-10-03", amount: 20000, note: "Ужин" },
    { id: "salary", kind: "income", accountId: "second", categoryId: salary, date: "2026-10-03", amount: 50000, note: "" },
    { id: "move", kind: "transfer", accountId: state.accounts[0].id, toId: "second", date: "2026-10-03", amount: 10000, received: 10000, note: "" },
  ];
  await page.goto("/");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  page.on("dialog", (dialog) => dialog.type() === "prompt" ? dialog.accept("Моя карта") : dialog.accept());
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: "grouping.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(state)) });
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  await page.getByLabel("Месяц", { exact: true }).fill("2026-10");
  await expect(page.locator(".history-group")).toHaveCount(2);
  const dateGroup = page.locator(".history-group").filter({ has: page.getByRole("button", { name: /3 октября 2026/ }) });
  const dateToggle = dateGroup.locator(".history-group-toggle");
  await expect(dateGroup.locator(".entry")).toHaveCount(3);
  await expect(dateGroup.locator(".history-group-totals")).toContainText("−200,00 ₽");
  await expect(dateGroup.locator(".history-group-totals")).toContainText("+500,00 ₽");
  await expect(dateGroup.locator(".history-group-totals")).toContainText("Переводы: 100,00 ₽");
  await dateToggle.click();
  await expect(dateToggle).toHaveAttribute("aria-expanded", "false");
  await expect(dateGroup.locator(".entry")).toHaveCount(0);
  await expect(dateGroup.locator(".history-group-totals")).toContainText("+500,00 ₽");
  await dateToggle.press("Enter");
  await expect(dateGroup.locator(".entry")).toHaveCount(3);
  await page.getByLabel("Группировка истории").selectOption("category");
  await expect(page.locator(".history-group")).toHaveCount(3);
  await expect(page.locator('.history-group-toggle[aria-expanded="false"]')).toHaveCount(3);
  await expect(page.locator(".history .entry")).toHaveCount(0);
  await expect(page.locator(".history h2 .count")).toHaveText("4");
  const foodGroup = page.locator(".history-group").filter({ has: page.getByRole("button", { name: /Еда/ }) });
  const foodToggle = foodGroup.locator(".history-group-toggle");
  await expect(foodGroup.locator(".entry")).toHaveCount(0);
  await expect(foodGroup.locator(".history-group-totals")).toContainText("−300,00 ₽");
  await expect(foodToggle.locator(".count")).toHaveText("2");
  await foodToggle.click();
  await expect(foodToggle).toHaveAttribute("aria-expanded", "true");
  await expect(foodGroup.locator(".entry")).toHaveCount(2);
  await expect(foodGroup.locator(".entry time")).toHaveText(["4 окт", "3 окт"]);
  await expect(foodGroup.locator('time[datetime="2026-10-04"]')).toBeVisible();
  await expect(foodGroup.locator('time[datetime="2026-10-03"]')).toBeVisible();
  await expect(page.locator('.history-group-toggle[aria-expanded="false"]')).toHaveCount(2);
  await foodToggle.click();
  await expect(foodGroup.locator(".entry")).toHaveCount(0);
  await foodToggle.press("Enter");
  await expect(foodGroup.locator(".entry")).toHaveCount(2);
  const transferGroup = page.locator(".history-group").filter({ has: page.getByRole("button", { name: /Переводы/ }) });
  await expect(transferGroup.locator(".history-group-totals")).toContainText("100,00 ₽");
  await transferGroup.locator(".history-group-toggle").click();
  await expect(transferGroup.locator("time")).toBeVisible();
  await expect(transferGroup.locator("time")).toHaveText("3 окт");
  await page.getByLabel("Группировка истории").selectOption("date");
  await expect(dateToggle).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("Группировка истории").selectOption("category");
  await expect(foodToggle).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Счета", exact: true }).click();
  const card = page.locator(".account-card").filter({ hasText: "Карта" });
  const rename = card.getByRole("button", { name: "Переименовать счёт", exact: true });
  const buttonBox = await rename.boundingBox();
  const headingBox = await card.locator("h2").boundingBox();
  expect(buttonBox!.width).toBeLessThanOrEqual(44);
  expect(buttonBox!.x).toBeGreaterThan(headingBox!.x);
  await rename.click();
  await expect(page.getByRole("heading", { name: "Моя карта", exact: true })).toBeVisible();
  const renamedCard = page.locator(".account-card").filter({ has: page.getByRole("heading", { name: "Моя карта", exact: true }) });
  await renamedCard.getByRole("button", { name: "Добавить расход со счёта Моя карта" }).click();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Счёт", exact: true })).toHaveValue("second");
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть", exact: true }).click();
  await renamedCard.getByRole("button", { name: "Добавить доход на счёт Моя карта" }).click();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "Счёт", exact: true })).toHaveValue("second");
  await page.getByRole("dialog").getByRole("button", { name: "Закрыть", exact: true }).click();
  await renamedCard.getByRole("combobox", { name: "Валюта счёта Моя карта" }).selectOption("USD");
  await expect(renamedCard.getByRole("combobox", { name: "Валюта счёта Моя карта" })).toHaveValue("USD");
  await expect(page.getByLabel("Фильтр счетов")).toHaveCount(0);
  await renamedCard.locator("strong").click();
  await expect(page.getByLabel("Фильтр счетов")).toHaveValue("second");
  await expect(page.getByLabel("Месяц", { exact: true })).toHaveValue("2026-10");
  await expect(page.locator(".history h2 .count")).toHaveText("4");
  await page.getByRole("button", { name: "Счета", exact: true }).click();
  await page.getByRole("button", { name: state.accounts[0].name, exact: true }).press("Enter");
  await expect(page.getByLabel("Фильтр счетов")).toHaveValue(state.accounts[0].id);
  await expect(page.locator(".history h2 .count")).toHaveText("1");
  await expect(page.locator(".history-group")).toHaveCount(1);
  await expect(page.locator(".history-group-toggle")).toContainText("Переводы");
});

test.describe("сенсорные выпадающие списки", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("не оставляют синюю рамку даже при сохранённом фокусе", async ({ page }) => {
    await page.goto("/");
    const grouping = page.getByLabel("Группировка истории");
    await grouping.selectOption("category");
    await grouping.focus();
    expect(await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)).toBe(true);
    await expect(grouping).toHaveCSS("outline-style", "none");
    const filter = page.getByLabel("Фильтр категорий");
    await filter.focus();
    await expect(filter).toHaveCSS("outline-style", "none");
  });
});
