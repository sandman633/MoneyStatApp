import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const api = new URL(env.VITE_API_URL || "http://127.0.0.1:8080");
  if (api.protocol !== "https:" && !(api.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname))) throw Error("VITE_API_URL requires HTTPS or HTTP localhost");
  return {
  plugins: [react(), {
    name: "moneystat-ios-preview",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (mode !== "ios-preview") return html;
        return html.replace("/src/main.tsx", "/src/iosPreview.tsx")
          .replace("connect-src 'self' ws:", "connect-src 'none'");
      },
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
