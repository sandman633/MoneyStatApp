import type { CapacitorConfig } from "@capacitor/cli";
const config: CapacitorConfig = {
  appId: "app.moneystat.mobile",
  appName: "MoneyStat",
  webDir: "dist",
  android: {
    // Keep the WebView inside system bars/cutouts when Android 15 enforces
    // edge-to-edge. Older Android versions keep their normal layout.
    adjustMarginsForEdgeToEdge: "auto",
  },
};
export default config;
