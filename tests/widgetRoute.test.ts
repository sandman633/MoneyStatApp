import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeWidgetRoute, getWidgetRoute, publishWidgetRoute, subscribeWidgetRoute } from "../src/widgetRoute";

afterEach(() => {
  const request = getWidgetRoute();
  if (request) consumeWidgetRoute(request);
});
describe("widget quick navigation", () => {
  it("only accepts income and expense strings, no data payload", () => {
    for (const bad of [null, 10, "transfer", "income?amount=10", { kind: "income" }]) {
      publishWidgetRoute(bad);
      expect(getWidgetRoute()).toBeNull();
    }
    publishWidgetRoute("income");
    expect(getWidgetRoute()).toEqual({ kind: "income" });
  });
  it("consumes once, keeps latest route and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeWidgetRoute(listener);
    publishWidgetRoute("income");
    const first = getWidgetRoute()!;
    publishWidgetRoute("expense");
    const latest = getWidgetRoute()!;
    expect(consumeWidgetRoute(first)).toBe(false);
    expect(consumeWidgetRoute(latest)).toBe(true);
    expect(consumeWidgetRoute(latest)).toBe(false);
    expect(getWidgetRoute()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    publishWidgetRoute("expense");
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
