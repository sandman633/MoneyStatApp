import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeWidgetRoute, getWidgetRoute, publishWidgetRoute, subscribeWidgetRoute } from "../src/widgetRoute";

afterEach(() => {
  const request = getWidgetRoute();
  if (request) consumeWidgetRoute(request);
});
describe("widget quick navigation", () => {
  it("rejects unknown routes and data payloads", () => {
    for (const bad of [null, 10, "transfer", "income?amount=10", { kind: "income" }]) {
      publishWidgetRoute(bad);
      expect(getWidgetRoute()).toBeNull();
    }
    publishWidgetRoute("income");
    expect(getWidgetRoute()).toEqual({ kind: "income" });
  });
  it("opens the overview with an optional, validated account reference", () => {
    publishWidgetRoute("overview", "cash");
    expect(getWidgetRoute()).toBeNull();
    publishWidgetRoute("overview");
    expect(getWidgetRoute()).toEqual({ kind: "overview" });
    const ref = crypto.randomUUID();
    publishWidgetRoute("overview", ref);
    expect(getWidgetRoute()).toEqual({ kind: "overview", ref });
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

describe("account binding", () => {
  it("rejects malformed or data-bearing links and keeps a valid account reference", () => {
    for (const bad of [false, "", 42, "cash", "123&amount=50", { amount: 50 }]) {
      publishWidgetRoute("expense", bad);
      expect(getWidgetRoute()).toBeNull();
    }
    const ref = crypto.randomUUID();
    publishWidgetRoute("income", ref);
    expect(getWidgetRoute()).toEqual({ kind: "income", ref });
  });
  it("isolates profiles and exports only display data with a stable reference", async () => {
    const { widgetAccounts } = await import("../src/widgetRoute");
    const { indexOverview } = await import("../src/overviewModel");
    const { initialState } = await import("../src/model");
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    try {
      const state = initialState();
      const a = state.accounts[0];
      a.opening = -1234;
      state.accounts.push({ id: "cash", name: "Cash", opening: 100, currency: "USD" });
      const ref = widgetAccounts.reference("personal", a.id);
      const rows = widgetAccounts.snapshot("personal", indexOverview(state), a.id, (n, c) => n + c);
      expect(rows[0]).toEqual({ name: a.name, ref, balance: "-1234RUB", preferred: true });
      expect(rows[1].balance).toBe("100USD");
      expect(rows[1].ref).not.toBe(ref);
      expect(widgetAccounts.reference("family", a.id)).not.toBe(ref);
    } finally { vi.unstubAllGlobals(); }
  });
});
