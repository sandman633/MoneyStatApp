import { defineConfig } from "@playwright/test";
export default defineConfig({
  workers: 2,
  testDir: "./tests/e2e",
  use: {
    baseURL: "http://127.0.0.1:5173",
    headless: true,
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] }
      : {},
  },
  webServer: [{
    command: "npm run dev -- --port 5173",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
  }, {
    command: "npm run dev:server",
    env: { AUTH_MAIL_MODE: process.env.AUTH_MAIL_MODE ?? "directory" },
    url: "http://127.0.0.1:8080/healthz",
    reuseExistingServer: !process.env.CI && !process.env.AUTH_MAIL_MODE,
  }],
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 } } },
  ],
});
