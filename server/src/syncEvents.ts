import type { ServerResponse } from "node:http";

// One API process. No snapshots, user identifiers or credentials in the stream.
export class SyncEvents {
  private channels = new Map<string, Set<ServerResponse>>();

  private closing = false;
  close() {
    this.closing = true;
    for (const listeners of this.channels.values()) {
      for (const response of listeners) response.end();
    }
  }

  subscribe(key: string, response: ServerResponse) {
    if (response.destroyed) return;
    if (this.closing) { response.writeHead(503); response.end(); return; }
    const listeners = this.channels.get(key) ?? new Set<ServerResponse>();
    if (listeners.size >= 32) { response.writeHead(429); response.end(); return; }
    this.channels.set(key, listeners);
    listeners.add(response);
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    response.write("data: ready\n\n");
    const heartbeat = setInterval(() => {
      if (!response.write(": keepalive\n\n")) response.destroy();
    }, 25000);
    // Bound the lifetime of an authenticated connection even on an idle network.
    const expiry = setTimeout(() => response.end(), 30 * 60 * 1000);
    response.once("close", () => {
      clearInterval(heartbeat);
      clearTimeout(expiry);
      listeners.delete(response);
      if (!listeners.size) this.channels.delete(key);
    });
  }

  notify(key: string, disconnect = false) {
    const listeners = this.channels.get(key);
    if (!listeners) return;
    for (const response of listeners) {
      if (response.writableEnded || response.destroyed) continue;
      if (disconnect) response.end("data: changed\n\n");
      else if (!response.write("data: changed\n\n")) response.destroy();
    }
  }
}
