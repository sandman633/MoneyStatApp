import { test, expect } from "@playwright/test";

test("пустая форма, произвольный день пополнения копилки и повторный вход", async ({ page }) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.clock.setFixedTime(new Date(2027, 0, 4, 12));
  await page.goto("/");
  await click("Продолжить без регистрации");
  await click("Счета");
  await click("Новый счёт");
  await page.getByLabel("Название счёта").fill("Копилка");
  await click("Сохранить");
  await click("Новый автоплатёж");
  const panel = page.getByRole("region", { name: "Автоплатежи" });
  await expect(panel.getByRole("combobox", { name: "Тип операции" })).toHaveValue("");
  await expect(panel.getByRole("combobox", { name: "Счёт", exact: true })).toHaveValue("");
  await expect(panel.getByLabel("Сумма")).toHaveValue("");
  await expect(panel.getByLabel("Число месяца")).toHaveValue("");
  await expect(panel.getByLabel("Начать с месяца")).toHaveValue("");
  await click("Сохранить автоплатёж");
  await expect(panel.locator(".recurring-item")).toHaveCount(0);
  await panel.getByRole("combobox", { name: "Тип операции" }).selectOption("transfer");
  await expect(panel.getByRole("combobox", { name: "Куда", exact: true })).toHaveValue("");
  await panel.getByRole("combobox", { name: "Откуда" }).selectOption({ label: "Основной счёт · RUB" });
  await panel.getByLabel("Число месяца").fill("17");
  await panel.getByLabel("Начать с месяца").fill("2027-01");
  await panel.getByRole("combobox", { name: "Куда", exact: true }).selectOption({ label: "Копилка · RUB" });
  await panel.getByLabel("Сумма · RUB").fill("5000");
  await panel.getByLabel("Комментарий").fill("Отпуск");
  if (page.viewportSize()!.width <= 720) {
    // iOS automatically magnifies controls whose computed font size is <16px.
    const sizes = await panel.locator("form :is(input, select, textarea)").evaluateAll(
      controls => controls.map(control => Number.parseFloat(getComputedStyle(control).fontSize)),
    );
    expect(sizes.every(size => size >= 16)).toBe(true);
    for (const field of ["Комментарий", "Сумма · RUB", "Число месяца", "Начать с месяца"]) {
      await panel.getByLabel(field).focus();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  }
  await click("Сохранить автоплатёж");
  await expect(panel).toContainText("17.01.2027");
  await click("Обзор");
  await expect(page.locator(".entry")).toHaveCount(0);
  await page.clock.setFixedTime(new Date(2027, 0, 19, 12));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".entry")).toHaveCount(1);
  await expect(page.locator(".entry time")).toHaveAttribute("datetime", "2027-01-17");
  await expect(page.locator(".entry")).toContainText("Автоплатёж");
  await page.reload();
  await expect(page.locator(".entry")).toHaveCount(1);
  await click("Счета");
  await expect(panel).toContainText("17.02.2027");
  await expect(page.locator(".account-card").filter({hasText:"Копилка"}).locator("strong")).toContainText("5 000");
  await click("Пауза");
  await expect(panel).toContainText("На паузе");
  await click("Продолжить");
  await expect(panel).toContainText("17.02.2027");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
