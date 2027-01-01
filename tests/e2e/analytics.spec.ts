import { test, expect } from "./fixtures";
import { initialState } from "../../src/model";

test("аналитика: категории, дни, месяцы, годы, сравнение и подсказка обзора", async ({ page }, info) => {
  const s = initialState(), accountId = s.accounts[0].id, food = s.categories[0].id;
  s.categories.push({ id: "restaurants", name: "Рестораны", kind: "expense", color: "#65a88c", icon: "utensils" });
  s.entries = [
    { id: "salary", kind: "income", accountId, categoryId: s.categories.find(c => c.kind === "income")!.id, date: "2026-10-03", amount: 500000, note: "Октябрьская зарплата" },
    { id: "a", kind: "expense", accountId, categoryId: food, date: "2026-10-03", amount: 10000, note: "" },
    { id: "b", kind: "expense", accountId, categoryId: "restaurants", date: "2026-10-03", amount: 20000, note: "" },
    { id: "c", kind: "expense", accountId, categoryId: food, date: "2026-10-15", amount: 30000, note: "" },
    { id: "d", kind: "expense", accountId, categoryId: food, date: "2026-09-03", amount: 20000, note: "" },
    { id: "e", kind: "expense", accountId, categoryId: food, date: "2025-10-03", amount: 10000, note: "" },
  ];
  await page.goto("/");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator('input[accept=".json,application/json"]').setInputFiles({ name: "analytics.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(s)) });
  await expect(page.getByRole("status")).toContainText("восстановлена");
  await page.getByRole("button", { name: "Аналитика", exact: true }).click();
  const filters = page.getByRole("region", { name: "Фильтры аналитики" });
  const primary = filters.getByRole("button", { name: /^Основной период/ });
  const comparison = filters.getByRole("button", { name: /^Период сравнения/ });
  const calendar = (label: string) => filters.getByRole("group", { name: "Календарь: " + label });
  const showMonth = async (label: string, year: number, month: number) => {
    await calendar(label).getByLabel("Год календаря").selectOption(String(year));
    await calendar(label).getByLabel("Месяц календаря", { exact: true }).selectOption(String(month));
  };
  const day = (label: string, date: string) => calendar(label).locator(`button[data-date="${date}"]`);
  const wholeMonth = async (year: number, month: number) => {
    await primary.click();
    await showMonth("Основной период", year, month);
    await calendar("Основной период").getByRole("button", { name: "Весь месяц" }).click();
  };
  await primary.click();
  await showMonth("Основной период", 2026, 10);
  if (page.viewportSize()!.width <= 650) {
    expect(await calendar("Основной период").evaluate(el => {
      const field = el.getBoundingClientRect(), grid = el.closest(".analytics-fields")!.getBoundingClientRect();
      return field.left >= grid.left - 1 && field.right <= grid.right + 1 && el.scrollWidth <= el.clientWidth + 1;
    })).toBe(true);
  }
  await calendar("Основной период").getByRole("button", { name: "Весь месяц" }).click();
  await expect(primary).toContainText("01.10.2026 — 31.10.2026");
  await expect(filters.locator(".comparison-range")).toContainText("01.09.2026 — 30.09.2026");

  const chart = page.locator(".category-chart");
  await expect(chart.locator(".change-bars button")).toHaveCount(2);
  await expect(chart.locator(".change-detail")).toContainText("100%");
  await chart.getByRole("button", { name: /Рестораны/ }).click();
  await expect(chart.locator(".change-detail")).toContainText("Ранее расходов не было");
  await chart.getByText("Год к году").click();
  await expect(chart.locator(".change-detail")).toContainText("16,67");
  await expect(chart.locator(".change-detail")).toContainText("11.2025 – 10.2026");
  const headings = page.locator(".analytics-page summary");
  await expect(headings).toHaveCount(5);
  for (const heading of await headings.all()) {
    await heading.click();
    await expect(heading.locator("..")).toHaveJSProperty("open", false);
    await heading.click();
  }
  await expect(chart.locator(".change-detail")).toContainText("16,67");
  await chart.getByText("Месяц к месяцу").click();

  // A first tap does not change the report; a second, earlier date normalizes the range.
  await primary.click();
  await day("Основной период", "2026-10-01").click();
  await expect(primary).toContainText("01.10.2026 — 31.10.2026");
  await expect(page.getByTestId("analytics-total")).toHaveText("600,00 ₽");
  await showMonth("Основной период", 2026, 9);
  await day("Основной период", "2026-09-01").click();
  await expect(primary).toContainText("01.09.2026 — 01.10.2026");
  await expect(page.getByTestId("analytics-total")).toHaveText("200,00 ₽");
  await primary.click();
  await day("Основной период", "2026-09-02").click();
  await calendar("Основной период").getByRole("button", { name: "Отмена" }).click();
  await expect(primary).toContainText("01.09.2026 — 01.10.2026");
  await wholeMonth(2026, 10);
  await filters.getByRole("combobox", { name: "Сравнение", exact: true }).selectOption("custom");
  await expect(comparison).toContainText("01.09.2026 — 30.09.2026");
  await comparison.click();
  await day("Период сравнения", "2026-09-30").click();
  await day("Период сравнения", "2026-09-01").click();
  await expect(comparison).toContainText("01.09.2026 — 30.09.2026");
  await wholeMonth(2026, 11);
  await expect(comparison).toContainText("01.09.2026 — 30.09.2026");
  await wholeMonth(2026, 10);
  await filters.getByRole("combobox", { name: "Сравнение", exact: true }).selectOption("month");
  await page.getByRole("button", { name: "Снять выбор", exact: true }).click();
  await page.getByRole("checkbox", { name: "Еда", exact: true }).check();
  await page.getByRole("checkbox", { name: "Рестораны", exact: true }).check();
  await expect(page.getByTestId("analytics-total")).toHaveText("600,00 ₽");
  await expect(page.locator(".analytics-comparison")).toHaveCount(0);
  await expect(page.locator(".analytics-chart")).toHaveCount(1);
  await page.locator(".chart-periods button").first().click();
  await expect(page.getByTestId("analytics-change")).toContainText("200%");
  await expect(page.locator(".current-column")).toHaveCount(31);
  await expect(page.locator(".previous-column")).toHaveCount(30);
  await page.locator(".current-column").last().click();
  await expect(page.getByRole("tooltip")).toContainText("Нет соответствующей даты");
  await page.getByRole("button", { name: "2026-10-03: 300,00 ₽, операций: 2", exact: true }).click();
  await expect(page.locator(".histogram-detail").first()).toContainText("Рестораны: 200,00");
  const scroll = page.locator(".histogram-scroll");
  await scroll.evaluate(el => { el.scrollLeft = 0; });
  await scroll.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  const bars = page.locator(".histogram-pair-bars").first();
  const left = await bars.locator(".previous-column").boundingBox();
  const right = await bars.locator(".current-column").boundingBox();
  expect(left!.x).toBeLessThan(right!.x);
  await expect(page.locator(".chart-periods button").first()).toContainText("Сравнение");
  await expect(page.locator(".analytics-table thead th").nth(1)).toHaveText("Период сравнения");
  const category = page.getByRole("button", { name: "Еда", exact: true });
  await category.click();
  await expect(category).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".category-details:visible")).toContainText("15.10.2026");
  await expect(page.locator(".category-details:visible .category-periods section").first()).toContainText("Период сравнения");
  if (page.viewportSize()!.width <= 650) {
    const table = page.locator(".analytics-table-wrap");
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(page.locator(".mobile-cell-label:visible").first()).toHaveText("Сравнение");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await category.click();
  await expect(page.locator(".category-details:visible")).toHaveCount(0);
  await page.getByLabel("Тип операций").selectOption("income");
  await expect(page.getByTestId("analytics-total")).toHaveText("5 000,00 ₽");
  await page.getByRole("button", { name: "Зарплата", exact: true }).click();
  await expect(page.locator(".category-details:visible")).toContainText("Октябрьская зарплата");
  await page.getByLabel("Тип операций").selectOption("expense");
  await page.screenshot({ path: `test-results/analytics-${info.project.name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("combobox", { name: "Разрез", exact: true }).selectOption("month");
  await expect(page.locator(".current-column")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Сравнение", exact: true }).selectOption("year");
  await page.locator(".chart-periods button").first().click();
  await expect(page.getByTestId("analytics-change")).toContainText("500%");
  await page.getByRole("combobox", { name: "Разрез", exact: true }).selectOption("year");
  await primary.click();
  await showMonth("Основной период", 2025, 1);
  await day("Основной период", "2025-01-01").click();
  await showMonth("Основной период", 2026, 12);
  await day("Основной период", "2026-12-31").click();
  await expect(page.locator(".current-column")).toHaveCount(2);
  await expect(page.getByTestId("analytics-total")).toHaveText("900,00 ₽");
  await page.getByRole("combobox", { name: "Валюта аналитики", exact: true }).selectOption("USD");
  await expect(page.getByTestId("analytics-total")).toContainText("$");
  await primary.click();
  await showMonth("Основной период", 2027, 1);
  await day("Основной период", "2027-01-01").click();
  await showMonth("Основной период", 2026, 12);
  await day("Основной период", "2026-12-31").click();
  await expect(primary).toContainText("31.12.2026 — 01.01.2027");
  await expect(page.locator(".analytics-page [role=alert]")).toHaveCount(0);
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  await page.getByLabel("Месяц", { exact: true }).fill("2026-10");
  await page.locator(".legend button").filter({ hasText: "Еда" }).focus();
  await expect(page.getByRole("tooltip")).toContainText("Больше на 200,00");
  await expect(page.getByRole("tooltip")).toContainText("100%");
});
