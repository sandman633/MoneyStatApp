import { Capacitor } from "@capacitor/core";
import React from "react";
import { createRoot } from "react-dom/client";
import AccountApp from "./AccountApp";
import "./style.css";
import { startWidgetRoutes } from "./widgetRoute";
startWidgetRoutes();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AccountApp />
  </React.StrictMode>,
);

// Native builds already ship all assets. Only the deployed web app needs an offline cache.
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && location.protocol !== "file:" &&
    "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("./offline-worker.js").catch(() => {
    console.warn("Не удалось подготовить запуск веб-приложения без сети.");
  });
}
