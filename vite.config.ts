import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const api = new URL(env.VITE_API_URL || "http://127.0.0.1:8080");
  if (api.protocol !== "https:" && !(api.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname))) throw Error("VITE_API_URL requires HTTPS or HTTP localhost");
  return {
  plugins: [react(), {
    name: "moneystat-offline-shell",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const paths = Object.keys(bundle).filter(p => p === "index.html" || p.startsWith("assets/"));
      const worker = readFileSync("scripts/offline-worker.js", "utf8");
      const hash = createHash("sha256").update(worker);
      for (const path of paths.sort()) {
        const file = bundle[path];
        hash.update(path).update(file.type === "chunk" ? file.code : file.source);
      }
      this.emitFile({ type: "asset", fileName: "offline-worker.js", source: worker
        .replace("__BUILD_ID__", hash.digest("hex")).replace("__ASSETS__", JSON.stringify(paths)) });
    },
  }, {
    name: "moneystat-api-csp",
    transformIndexHtml(html) {
      return html.replace("connect-src 'self' ws:", `connect-src 'self' ws: ${api.origin}`);
    },
  }],
  base: "./",
  test: { include: ["tests/**/*.test.ts"] },
};
});
