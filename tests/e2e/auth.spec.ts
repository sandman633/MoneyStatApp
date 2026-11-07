import { test, expect } from "@playwright/test";

test("регистрация, тестовая почта, изоляция профилей, офлайн и восстановление пароля", async ({ page, context }, info) => {
  const email = `auth-${info.project.name}-${Date.now()}@example.com`;
  const otherEmail = `other-${info.project.name}-${Date.now()}@example.com`;
  const password = "my long test password phrase";
  async function register(address: string) {
    await page.getByRole("button", { name: "Создать аккаунт", exact: true }).click();
    await page.getByLabel("Ваше имя", { exact: true }).fill("Тестовый пользователь");
    await page.getByLabel("Email", { exact: true }).fill(address);
    await page.getByLabel("Пароль", { exact: true }).fill(password);
    await page.getByLabel("Повторите пароль", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("письмо");
    await page.getByLabel("Пароль", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page.getByRole("button", { name: "Счета", exact: true })).toBeVisible();
  }
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Войти в MoneyStat" })).toBeVisible();
  await register(email);
  await page.getByRole("button", { name: "Доход", exact: true }).click();
  await page.getByLabel("Сумма · RUB").fill("777");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.locator(".balance-card strong")).toContainText("777");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Telegram-бот" })).toHaveCount(0);
  await page.screenshot({ path: `test-results/account-${info.project.name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const mail = await context.newPage();
  await mail.goto("http://127.0.0.1:8080/dev/mailbox");
  await mail.locator("article").filter({ hasText: email }).getByRole("link", { name: "Открыть ссылку" }).click();
  await mail.getByRole("button", { name: "Подтвердить почту" }).click();
  await expect(mail.getByRole("status")).toContainText("Почта подтверждена");
  await mail.close();
  await page.getByRole("button", { name: "Проверить аккаунт" }).click();
  await expect(page.getByText("Почта подтверждена", { exact: true })).toBeVisible();

  await page.route("http://127.0.0.1:8080/v1/**", (route) => route.abort());
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("moneystat.auth.v1")!);
    saved.expiresAt = Date.now() - 1;
    localStorage.setItem("moneystat.auth.v1", JSON.stringify(saved));
  });
  await page.reload();
  await expect(page.locator(".balance-card strong")).toContainText("777");
  await expect(page.locator(".account-notice")).toContainText("офлайн");
  await page.unroute("http://127.0.0.1:8080/v1/**");
  await page.route("http://127.0.0.1:8080/v1/**", (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST" } })
    : route.fulfill({ status: 401, json: { error: "Сессия истекла" }, headers: { "access-control-allow-origin": "*" } }));
  await page.reload();
  await expect(page.locator(".balance-card strong")).toContainText("777");
  await expect(page.locator(".account-notice")).toContainText("Нужен повторный вход");
  await page.unroute("http://127.0.0.1:8080/v1/**");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("button", { name: "Выйти из аккаунта" }).click();
  await register(otherEmail);
  await expect(page.locator(".balance-card strong")).not.toContainText("777");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.getByRole("button", { name: "Выйти из аккаунта" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Забыли пароль?" }).click();
  await page.getByRole("button", { name: "Отправить письмо", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("письмо");
  const reset = await context.newPage();
  await reset.goto("http://127.0.0.1:8080/dev/mailbox");
  await reset.locator("article").filter({ hasText: email }).filter({ hasText: "Восстановление" }).getByRole("link").click();
  await reset.getByLabel("Новый пароль", { exact: false }).fill(password + " new");
  await reset.getByLabel("Повторите пароль").fill(password + " new");
  await reset.getByRole("button", { name: "Изменить пароль" }).click();
  await expect(reset.getByRole("status")).toContainText("Пароль изменён");
  await reset.close();
  await page.getByRole("button", { name: "Уже есть аккаунт? Войти" }).click();
  await page.getByLabel("Пароль", { exact: true }).fill(password + " new");
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page.locator(".balance-card strong")).toContainText("777");
});
