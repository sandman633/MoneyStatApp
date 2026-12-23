import { serverUrl, type AuthSession } from "./authClient";

// Fetch allows a Bearer header without putting the session token in a URL.
// A new stream always triggers a read to cover writes missed while disconnected.
export function watchSync(session: AuthSession, refresh: () => void) {
  const path = session.space ? `/v1/families/${encodeURIComponent(session.space.id)}/sync-events` : "/v1/sync-events";
  let active: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 2000;
  let unsupported = false;

  async function connect() {
    if (active || unsupported || document.hidden || !navigator.onLine) return;
    clearTimeout(retry);
    const controller = active = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const watchdog = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => controller.abort(), 65000);
    };
    try {
      watchdog();
      const response = await fetch(serverUrl(session.server) + path, {
        headers: { Authorization: `Bearer ${session.token}`, Accept: "text/event-stream" },
        cache: "no-store", signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if ([401, 403, 404, 405].includes(response.status) ||
          (response.ok && (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")))) {
        unsupported = true;
        if (response.status === 401 || response.status === 403) refresh();
        return;
      }
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted) break;
        watchdog();
        delay = 2000;
        const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
        pending = lines.pop()!;
        if (pending.length > 1024) break;
        if (lines.some(line => line === "data: ready" || line === "data: changed")) refresh();
      }
    } catch { /* The regular sync path handles offline writes and user-visible errors. */ }
    finally {
      clearTimeout(timeout);
      controller.abort();
      if (active === controller) {
        active = undefined;
        if (!unsupported) {
          retry = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 60000);
        }
      }
    }
  }
  function stop() {
    clearTimeout(retry);
    active?.abort();
    active = undefined;
  }
  function resume() {
    stop();
    void connect();
  }
  void connect();
  window.addEventListener("online", resume);
  window.addEventListener("offline", stop);
  document.addEventListener("visibilitychange", resume);
  return () => {
    stop();
    window.removeEventListener("online", resume);
    window.removeEventListener("offline", stop);
    document.removeEventListener("visibilitychange", resume);
  };
}
