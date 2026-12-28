import { test, expect } from "./fixtures";
test("доход, расход, валютный перевод, перезапуск и копия", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Доход", exact: true }).click();
  await page.getByLabel("Сумма · RUB").fill("50000");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator(".balance-card strong")).toContainText("50");
  await page.getByRole("button", { name: "Расход", exact: true }).click();
  await page.getByLabel("Сумма · RUB").fill("1250,50");
  await page.getByRole("button", { name: "Еда", exact: true }).click();
  await page.getByLabel("Заметка").fill("Продукты на неделю");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator(".entry")).toHaveCount(2);
  await page.getByRole("button", { name: "Счета", exact: true }).click();
  await page.getByRole("button", { name: "Новый счёт", exact: true }).click();
  await page.getByLabel("Название счёта").fill("Долларовый");
  await page.getByLabel("Валюта", { exact: true }).selectOption("USD");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await page.getByRole("button", { name: "Перевод", exact: true }).click();
  await page.getByLabel("Сумма · RUB").fill("9000");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(
    page.locator(".account-card").filter({ hasText: "Долларовый" }),
  ).toContainText("100,00");
  await page.reload();
  await expect(page.locator(".entry")).toHaveCount(3);
  await expect(
    page.locator(".stat-card").filter({ hasText: "Расходы за месяц" }),
  ).toContainText("1 250,50");
  await page.screenshot({
    path: `test-results/overview-${info.project.name}.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await page.getByLabel("Название", { exact: true }).fill("Кофе");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator(".category-chips")).toContainText([
    "Кофе",
    "Зарплата",
  ]);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Экспорт JSON" }).click();
  const download = await downloadEvent;
  const path = await download.path();
  page.on("dialog", (dialog) => dialog.accept());
  await page.locator('input[accept=".json,application/json"]').setInputFiles(path!);
  await expect(page.getByRole("status")).toContainText("восстановлена");
});

test("последний фильтр счетов сохраняется при перезапуске", async ({ page }) => {
  await page.goto("/");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const filter = page.getByLabel("Фильтр счетов");
  await expect(filter).toHaveValue("all");
  await click("Счета");
  await click("Новый счёт");
  await page.getByLabel("Название счёта").fill("Копилка");
  await click("Сохранить");
  await page.locator(".account-card").filter({ hasText: "Копилка" }).locator("strong").click();
  const selected = await filter.inputValue();
  expect(selected).not.toBe("all");
  await page.reload();
  await expect(filter).toHaveValue(selected);
  await expect(page.locator(".balance-card")).toContainText("Выбранный счёт");
  await filter.selectOption("all");
  await page.reload();
  await expect(filter).toHaveValue("all");
  await filter.selectOption(selected);
  await page.reload();
  await expect(filter).toHaveValue(selected);
  // A stale saved ID (e.g. after a remote account move) must never hide all data.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith("moneystat.overview.account.v1:"));
    if (!key) throw Error("Нет сохранённого фильтра");
    localStorage.setItem(key, "missing-account");
  });
  await page.reload();
  await expect(filter).toHaveValue("all");
});
