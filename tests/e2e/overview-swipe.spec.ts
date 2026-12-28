import { test, expect } from "./fixtures";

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
  await swipe(-80, 5);
  await expect(month).toHaveValue("2025-12");
  await swipe(80, 5);
  await expect(month).toHaveValue("2026-01");
  await swipe(-30, 90);
  await expect(month).toHaveValue("2026-01");
  await page.getByLabel("Период", { exact: true }).selectOption("day");
  const day = page.getByLabel("День", { exact: true });
  await day.fill("2026-01-15");
  await swipe(-80, 0);
  await expect(day).toHaveValue("2026-01-15");
});
