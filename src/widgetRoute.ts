import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type WidgetOperationKind = "income" | "expense";
type WidgetRequest = { kind: WidgetOperationKind };
type WidgetBridge = {
  takePending(): Promise<{kind?: unknown}>;
  addListener(event: "widgetRouteAvailable", callback: () => void): Promise<PluginListenerHandle>;
};

// The bridge sends navigation only, never amounts, accounts, credentials or writes.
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

export function publishWidgetRoute(kind: unknown) {
  if (kind !== "income" && kind !== "expense") return;
  pending = { kind };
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
      publishWidgetRoute(result.kind);
    }).catch(() => { console.warn("Не удалось получить переход из виджета."); });
  };
  void bridge.addListener("widgetRouteAvailable", drain).then(() => drain()).catch(() => {
    // Older builds without the native bridge still open normally.
    console.warn("Быстрые действия виджета недоступны.");
  });
}
