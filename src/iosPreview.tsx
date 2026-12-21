import Appearance from "./Appearance";
import { createRoot } from "react-dom/client";
import Analytics from "./Analytics";
import { initialState, today, validate } from "./model";
import "./style.css";

// This build has no account, sync or persistent store. Never seed a real profile.
const state = initialState();
const month = today().slice(0, 7);
for (const [index, category] of state.categories.entries()) {
  for (const day of [1, 8, 15, 22]) {
    const amount = category.kind === "income" ? 350000 : (index + 2) * day * 125;
    state.entries.push({
      id: "sample-" + index + "-" + day, kind: category.kind, amount,
      accountId: state.accounts[0].id, categoryId: category.id,
      date: month + "-" + String(day).padStart(2, "0"), note: "",
    });
  }
}
validate(state);
createRoot(document.getElementById("root")!).render(
  <main style={{ padding: "calc(env(safe-area-inset-top) + 20px) 14px calc(env(safe-area-inset-bottom) + 20px)", maxWidth: 1100, margin: "auto" }}>
    <h1>MoneyStat · Демо</h1>
    <p>Пример за текущий месяц. Попробуйте сменить период или категорию. Данные вымышлены, подключение к серверу отключено.</p>
    <Appearance />
    <Analytics state={state} />
  </main>,
);
