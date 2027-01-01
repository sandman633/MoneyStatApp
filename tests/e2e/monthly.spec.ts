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
  await expect(panel.getByRole("combobox", { name: "Откуда", exact: true })).toHaveValue("");
  await expect(panel.getByRole("combobox", { name: "Куда", exact: true })).toHaveValue("");
  await expect(panel.getByLabel("Периодичность")).toHaveValue("1");
  await expect(panel.getByLabel("Сумма")).toHaveValue("");
  await expect(panel.getByLabel("Число месяца")).toHaveValue("");
  await expect(panel.getByLabel("Начать с месяца")).toHaveValue("");
  await click("Сохранить автоплатёж");
  await expect(panel.locator(".recurring-item")).toHaveCount(0);
  await expect(panel.getByRole("combobox", { name: "Куда", exact: true })).toHaveValue("");
  await panel.getByRole("combobox", { name: "Откуда", exact: true }).selectOption({ label: "Основной счёт · RUB" });
  await expect(panel).toContainText("Тип операции: Расход");
  await panel.getByLabel("Число месяца").fill("17");
  await panel.getByLabel("Начать с месяца").fill("2027-01");
  await panel.getByRole("combobox", { name: "Куда", exact: true }).selectOption({ label: "Копилка · RUB" });
  await expect(panel).toContainText("Тип операции: Перевод");
  await expect(panel.getByLabel("Категория")).toHaveCount(0);
  await panel.getByLabel("Сумма · RUB").fill("5000");
  await panel.getByLabel("Комментарий").fill("Отпуск");
  if (page.viewportSize()!.width <= 720) {
    // iOS automatically magnifies controls whose computed font size is <16px.
    const sizes = await panel.locator("form :is(input, select, textarea)").evaluateAll(
      controls => controls.map(control => Number.parseFloat(getComputedStyle(control).fontSize)),
    );
    expect(sizes.every(size => size >= 16)).toBe(true);
    for (const field of ["Комментарий", "Сумма · RUB", "Число месяца", "Начать с месяца"]) {
      const control = panel.getByLabel(field);
      await control.focus();
      expect(await control.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        const label = el.closest("label")!.getBoundingClientRect();
        return bounds.left >= label.left - 1 && bounds.right <= label.right + 1;
      })).toBe(true);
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

test("одна форма для дохода и расхода, полугодовой и годовой интервалы", async ({ page }) => {
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await page.clock.setFixedTime(new Date(2027, 0, 5, 12));
  await page.goto("/");
  await click("Продолжить без регистрации");
  await click("Счета");
  const panel = page.getByRole("region", { name: "Автоплатежи" });
  for (const [side, kind, interval, note] of [["Куда", "Доход", "6", "Проценты"], ["Откуда", "Расход", "12", "Страховка"]]) {
    await click("Новый автоплатёж");
    await panel.getByRole("combobox", { name: side, exact: true }).selectOption({ index: 1 });
    await expect(panel).toContainText("Тип операции: " + kind);
    await panel.getByLabel("Периодичность").selectOption(interval);
    await panel.getByLabel("Категория").selectOption({ index: 1 });
    await panel.getByLabel("Комментарий").fill(note);
    await panel.getByLabel("Сумма · RUB").fill("100");
    await panel.getByLabel("Число месяца").fill("15");
    await panel.getByLabel("Начать с месяца").fill("2027-01");
    await click("Сохранить автоплатёж");
  }
  const income = panel.locator(".recurring-item").filter({ hasText: "Проценты" });
  const expense = panel.locator(".recurring-item").filter({ hasText: "Страховка" });
  await expect(income).toContainText("Раз в полгода");
  await expect(expense).toContainText("Раз в год");
  await income.getByRole("button", { name: "Изменить" }).click();
  await expect(panel.getByRole("combobox", { name: "Откуда", exact: true })).toHaveValue("");
  await expect(panel.getByLabel("Периодичность")).toHaveValue("6");
  await click("Отмена");
  await expense.getByRole("button", { name: "Изменить" }).click();
  await expect(panel.getByRole("combobox", { name: "Куда", exact: true })).toHaveValue("");
  await expect(panel.getByLabel("Периодичность")).toHaveValue("12");
  await click("Отмена");
  await page.clock.setFixedTime(new Date(2027, 7, 15, 12));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(income).toContainText("15.01.2028");
  await expect(expense).toContainText("15.01.2028");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
