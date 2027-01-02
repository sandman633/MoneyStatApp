import type { OverviewIndex } from "./overviewModel";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type WidgetOperationKind = "income" | "expense";
type WidgetRequest = { kind: WidgetOperationKind | "overview"; ref?: string };
type WidgetAccount = { ref: string; name: string; balance: string; preferred: boolean };
type WidgetTheme = { mode: "light" | "dark" | "system"; hue: number };
type WidgetBridge = {
  updateTheme(theme: WidgetTheme): Promise<void>;
  takePending(): Promise<{kind?: unknown; ref?: unknown}>;
  updateAccounts(options: { accounts: WidgetAccount[] }): Promise<void>;
  addListener(event: "widgetRouteAvailable", callback: () => void): Promise<PluginListenerHandle>;
};

// The incoming route is navigation only. A separate outgoing snapshot has no ledger or credentials.
const bridge = registerPlugin<WidgetBridge>("WidgetRoute");
let pending: WidgetRequest | null = null;
const subscribers = new Set<() => void>();
let started = false;

export function getWidgetRoute() { return pending; }
export function subscribeWidgetRoute(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}
function notify() { for (const listener of subscribers) listener(); }

export function publishWidgetRoute(kind: unknown, ref?: unknown) {
  if (kind !== "income" && kind !== "expense" && kind !== "overview") return;
  if (ref !== undefined && (typeof ref !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ref))) return;
  pending = typeof ref === "string" ? { kind, ref } : { kind };
  notify();
}
export function consumeWidgetRoute(request: WidgetRequest) {
  if (pending !== request) return false;
  pending = null;
  notify();
  return true;
}

export function startWidgetRoutes() {
  if (started || Capacitor.getPlatform() !== "ios") return;
  started = true;
  // Register before draining: an incoming URL before JS is ready is kept in native
  // memory, and warm launches notify the listener. Serialize pulls to preserve order.
  let pull = Promise.resolve();
  const drain = () => {
    pull = pull.then(async () => {
      const result = await bridge.takePending();
      publishWidgetRoute(result?.kind, result?.ref);
    }).catch(() => { console.warn("Не удалось получить переход из виджета."); });
  };
  void bridge.addListener("widgetRouteAvailable", drain).then(() => drain()).catch(() => {
    // Older builds without the native bridge still open normally.
    console.warn("Быстрые действия виджета недоступны.");
  });
}

// URLs contain only an opaque, device-local reference scoped to the current profile.
export const widgetAccounts = {
  reference(profile: string, id: string) {
    const key = "moneystat.widget.v1:" + JSON.stringify([profile, id]);
    try {
      const current = localStorage.getItem(key);
      if (current) return current;
      const ref = crypto.randomUUID();
      localStorage.setItem(key, ref);
      return ref;
    } catch { return undefined; }
  },
  snapshot(profile: string, index: OverviewIndex, selected: string,
           format: (amount: number, currency: string) => string): WidgetAccount[] {
    const accounts: WidgetAccount[] = [];
    for (const [id, account] of index.accounts) {
      const ref = widgetAccounts.reference(profile, id);
      if (ref) accounts.push({ ref, name: account.name,
        balance: format(index.balances.get(id)!, account.currency), preferred: selected === id });
    }
    return accounts;
  }
};

// Theme updates never replay accounts from an earlier profile.
export function syncWidgetTheme(theme: WidgetTheme) {
  if (Capacitor.getPlatform() !== "ios") return;
  writes = writes.then(() => bridge.updateTheme(theme)).catch(() => {
    console.warn("Не удалось обновить оформление виджета.");
  });
}

// Serialize updates so a previous profile cannot publish after sign-out.
let writes = Promise.resolve();
export function syncWidget(accounts: WidgetAccount[]) {
  if (Capacitor.getPlatform() !== "ios") return;
  writes = writes.then(() => bridge.updateAccounts({ accounts })).catch(() => {
    console.warn("Не удалось обновить виджет MoneyStat.");
  });
}
