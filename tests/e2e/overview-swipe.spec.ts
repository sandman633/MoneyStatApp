import { test, expect } from "./fixtures";
import { initialState } from "../../src/model";

test.use({ hasTouch: true });

test("свайп по кругу меняет месяц, вертикальный жест и дневной режим не меняют период", async ({ page }) => {
  await page.goto("/");
  const month = page.getByLabel("Месяц", { exact: true });
  await month.fill("2026-01");
  const donut = page.locator(".donut");
  async function swipe(dx: number, dy: number) {
    await donut.evaluate((element, delta) => {
      const start = new Touch({ identifier: 1, target: element, clientX: 150, clientY: 150 });
      const end = new Touch({ identifier: 1, target: element, clientX: 150 + delta.dx, clientY: 150 + delta.dy });
      element.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [start], changedTouches: [start] }));
      element.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [end] }));
    }, { dx, dy });
  }
  await swipe(80, 5);
  await expect(month).toHaveValue("2025-12");
  await swipe(-80, 5);
  await expect(month).toHaveValue("2026-01");
  await swipe(32, 0);
  await expect(month).toHaveValue("2026-01");
  await swipe(-30, 90);
  await expect(month).toHaveValue("2026-01");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await swipe(-80, 0);
  await expect(month).toHaveValue("2026-02");
  await expect(page.locator(".donut-neighbor")).toHaveCount(0);
  expect(await page.locator(".donut-track").evaluate(el => el.getAnimations().length)).toBe(0);
  await page.getByLabel("Период", { exact: true }).selectOption("day");
  const day = page.getByLabel("День", { exact: true });
  await day.fill("2026-01-15");
  await swipe(-80, 0);
  await expect(day).toHaveValue("2026-01-15");
});

test("справа въезжает следующий месяц, слева предыдущий, сумма сохраняется после отпускания", async ({ page }) => {
  const state = initialState();
  const expense = { kind: "expense" as const, accountId: state.accounts[0].id, categoryId: state.categories[0].id, note: "" };
  state.entries = [
    { ...expense, id: "dec", date: "2026-12-01", amount: 1200 },
    { ...expense, id: "jan", date: "2027-01-01", amount: 3100 },
  ];
  await page.goto("/");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  page.on("dialog", dialog => dialog.accept());
  await page.locator('input[accept=".json,application/json"]').setInputFiles({
    name: "months.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(state)),
  });
  await expect(page.getByRole("status")).toContainText("восстановлена");
  await page.getByRole("button", { name: "Обзор", exact: true }).click();
  const month = page.getByLabel("Месяц", { exact: true });
  await month.fill("2027-01");
  const donut = page.locator(".donut");
  await expect(donut.locator("strong")).toContainText("31,00");
  await donut.evaluate(el => el.scrollIntoView({ block: "center" }));
  const box = (await donut.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  for (const { direction, from, to, label, amount } of [
    { direction: 1, from: "2027-01", to: "2026-12", label: /декабрь 2026/i, amount: "12,00" },
    { direction: -1, from: "2026-12", to: "2027-01", label: /январь 2027/i, amount: "31,00" },
  ]) {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const dx of [20, 45, 80]) {
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * direction, y }] });
    }
    const next = page.locator(".donut-neighbor");
    await expect(next.locator("span")).toHaveText(label);
    await expect(next.locator("strong")).toContainText(amount);
    const currentBox = (await donut.boundingBox())!;
    const nextBox = (await next.boundingBox())!;
    expect((currentBox.x - box.x) * direction).toBeGreaterThan(0);
    expect((nextBox.x - box.x) * direction).toBeLessThan(0);
    await expect(month).toHaveValue(from);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(month).toHaveValue(to);
    await expect(next).toHaveCount(0);
    await expect(donut.locator("span")).toHaveText(label);
    await expect(donut.locator("strong")).toContainText(amount);
    const finalBox = (await donut.boundingBox())!;
    expect(finalBox.x).toBeCloseTo(box.x, 0);
    expect(finalBox.y).toBeCloseTo(box.y, 0);
  }
});
