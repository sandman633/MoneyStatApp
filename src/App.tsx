import ExpenseDonut from "./ExpenseDonut";
import MonthlyPayments from "./MonthlyPayments";
import { deviceKey } from "./deviceProfile";
import { widgetAccounts, syncWidget, consumeWidgetRoute, getWidgetRoute, subscribeWidgetRoute } from "./widgetRoute";
import Appearance from "./Appearance";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Plus,
  Minus,
  Wallet,
  ChartPie,
  BarChart3,
  Settings,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  ShoppingBasket,
  Shapes,
  Trash2,
  Download,
  Upload,
  Check,
  Pencil,
  Leaf,
  type LucideIcon,
} from "lucide-react";
import {
  convert,
  id,
  money,
  rub,
  today,
  changeAccountCurrency,
  type State,
  type Kind,
  type Entry,
  type Category,
} from "./model";
import { profileChangedEvent, profileStore } from "./store";
import FinancialSync from "./SyncPanel";
import type { AuthSession } from "./authClient";
import { CategoryAppearance, categoryIcons } from "./CategoryAppearance";
import Analytics from "./Analytics";
import HistoryImport from "./HistoryImport";
import TelegramSync from "./TelegramSync";
import { changeText, expenseReport, monthRange, shiftRange } from "./analyticsModel";
import { groupHistory, indexOverview, operationDate, sumHistoryGroups, summarizeOverview } from "./overviewModel";
import { Capacitor } from "@capacitor/core";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
const currencyFormats = new Map<string, Intl.NumberFormat>();
function fmt(n: number, c = "RUB") {
  let formatter = currencyFormats.get(c);
  if (!formatter) {
    formatter = new Intl.NumberFormat("ru-RU", { style: "currency", currency: c, maximumFractionDigits: 2 });
    currencyFormats.set(c, formatter);
  }
  return formatter.format(n / 100);
}
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
function shiftedMonth(value: string, delta: number) {
  const d = new Date(value + "-02T12:00:00");
  d.setMonth(d.getMonth() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const monthName = (value: string) => monthFormat.format(new Date(value + "-02T12:00:00"));
function Symbol({ category }: { category?: Category }) {
  const Icon = categoryIcons[category?.icon ?? "other"] ?? Shapes;
  return <Icon size={22} />;
}
type Modal = Kind | "account" | "category" | null;
export default function App({ accountPanel, accountNotice, spaceNotice, emailVerified = false, syncSession }: { accountPanel?: ReactNode; accountNotice?: string; spaceNotice?: string; emailVerified?: boolean; syncSession?: AuthSession }) {
  const [{ load, change, restore, access, key: profileKey }] = useState(() => syncSession ? profileStore(syncSession.user.id) : profileStore(undefined, deviceKey));
  const accountPreferenceKey = `moneystat.overview.account.v1:${profileKey}`;
  function readAccountPreference() {
    try { return localStorage.getItem(accountPreferenceKey) || "all"; }
    catch { return "all"; }
  }
  const [permissions, setPermissions] = useState<{ revision: number; authors: Record<string, string>; owners: Record<string, string> }>({ revision: 0, authors: {}, owners: {} });
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);
  const [widgetEditor, setWidgetEditor] = useState(false);
  const widgetRequest = useSyncExternalStore(subscribeWidgetRoute, getWidgetRoute);
  const familyMember = syncSession?.space?.role === "member";
  const spaceReady = !syncSession?.space || permissions.revision > 0;
  const canManage = !familyMember && spaceReady;
  const canEdit = (entry: Entry) => spaceReady && (!familyMember || (entry.kind !== "transfer" && permissions.authors[entry.id] === syncSession?.user.id));
  const [syncStatus, setSyncStatus] = useState("");
  const periodInput = useRef<HTMLInputElement>(null);
  const [s, setS] = useState<State | null>(null),
    [error, setError] = useState(""),
    [tab, setTab] = useState(() => new URLSearchParams(location.hash.slice(1)).has("invite") ? "settings" : "overview"),
    [modal, setModal] = useState<Modal>(null),
    [month, setMonth] = useState(today().slice(0, 7)),
    [accountPreference, setAccountPreference] = useState(readAccountPreference),
    [displayMode, setDisplayMode] = useState("account"),
    [periodMode, setPeriodMode] = useState("month"),
    [day, setDay] = useState(today()),
    [category, setCategory] = useState("all"),
    [historyGroup, setHistoryGroup] = useState<"date" | "category">("date"),
    [toggledHistoryGroups, setToggledHistoryGroups] = useState<Set<string>>(() => new Set()),
    [quickAccountId, setQuickAccountId] = useState<string | null>(null),
    [hoverCategory, setHoverCategory] = useState<string | null>(null),
    [expensePanelExpanded, setExpensePanelExpanded] = useState(true),
    [historyPanelExpanded, setHistoryPanelExpanded] = useState(true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let alive = true;
    const reload = () => { void Promise.all([load(), access()]).then(([value, rights]) => { if (alive) { setS(value); setPermissions(rights); } }).catch(() => { if (alive) setError("Не удалось обновить локальное пространство."); }); };
    const updated = (event: Event) => { if ((event as CustomEvent).detail === profileKey) reload(); };
    window.addEventListener(profileChangedEvent, updated);
    void access().then((rights) => { if (alive) setPermissions(rights); });
    load()
      .then(setS)
      .catch(() =>
        setError(
          "Не удалось открыть локальную базу. Проверьте разрешение на хранение данных и перезапустите приложение.",
        ),
      );
    return () => { alive = false; window.removeEventListener(profileChangedEvent, updated); };
  }, []);
  useEffect(() => {
    // Defer until the current profile and permissions are loaded. Never replace
    // an open editor (including its unsaved draft) or an in-flight save.
    if (!widgetRequest || !s || !spaceReady || modal || busy) return;
    if (!consumeWidgetRoute(widgetRequest)) return;
    const target = widgetRequest.ref
      ? s.accounts.find(a => widgetAccounts.reference(profileKey, a.id) === widgetRequest.ref)
      : undefined;
    if (widgetRequest.ref && !target) {
      setError("Счёт виджета недоступен. Проверьте профиль и выберите счёт заново.");
      return;
    }
    setEditingEntry(null);
    if (widgetRequest.kind === "overview") {
      setError("");
      if (target) openAccountOverview(target.id);
      else setTab("overview");
      return;
    }
    setQuickAccountId(target?.id ?? null);
    if (target) setAccount(target.id);
    setError("");
    setTab("overview");
    setPeriodMode("month");
    setMonth(today().slice(0, 7));
    setWidgetEditor(true);
    setModal(widgetRequest.kind);
  }, [widgetRequest, s, spaceReady, modal, busy]);
  async function mutate(fn: (state: State) => void) {
    setBusy(true);
    setError("");
    try {
      setS(await change(fn));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  function shift(n: number) {
    if (periodMode === "day") {
      const d = new Date(day + "T12:00:00");
      d.setDate(d.getDate() + n);
      setDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
      return;
    }
    setMonth(value => shiftedMonth(value, n));
  }
  const index = useMemo(() => s ? indexOverview(s) : null, [s]);
  const account = index?.accounts.has(accountPreference) ? accountPreference : "all";
  function setAccount(value: string) {
    setAccountPreference(value);
    try { localStorage.setItem(accountPreferenceKey, value); }
    catch { /* The filter still works when local storage is unavailable. */ }
  }
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios" || !index || !spaceReady) return;
    syncWidget(widgetAccounts.snapshot(profileKey, index, account, fmt));
  }, [profileKey, index, account, spaceReady]);
  useEffect(() => () => syncWidget([]), [profileKey]);
  const selectedAccount = index?.accounts.get(account);
  const displayCurrency = displayMode === "account"
    ? selectedAccount?.currency ?? "RUB"
    : s && Object.hasOwn(s.rates, displayMode) ? displayMode : "RUB";
  const period = periodMode === "day" ? day : month;
  const overview = useMemo(() => s && index && tab === "overview"
    ? summarizeOverview(s, index, period, account, displayCurrency) : null,
    [s, index, tab, period, account, displayCurrency]);
  const visible = useMemo(() => overview ? overview.filtered
    .filter(e => category === "all" || e.categoryId === category)
    .sort((a, b) => a.date === b.date ? 0 : a.date > b.date ? -1 : 1) : [], [overview, category]);
  const historyGroups = useMemo<ReturnType<typeof groupHistory>>(() => s && index && overview
    ? groupHistory(s, index, visible, historyGroup, account, displayCurrency) : new Map(),
    [s, index, overview, visible, historyGroup, account, displayCurrency]);
  const historyTotals = useMemo(() => sumHistoryGroups(historyGroups), [historyGroups]);
  const overviewMonth = period.slice(0, 7);
  const previousMonthlyRange = useMemo(() => shiftRange(monthRange(overviewMonth), -1), [overviewMonth]);
  const hovered = hoverCategory ? index?.categories.get(hoverCategory) : undefined;
  const comparison = useMemo(() => {
    if (!s || !hovered || tab !== "overview") return { current: 0, previous: 0 };
    return {
      current: expenseReport(s, monthRange(overviewMonth), "month", [hovered.id], account, displayCurrency).total,
      previous: expenseReport(s, previousMonthlyRange, "month", [hovered.id], account, displayCurrency).total,
    };
  }, [s, hovered, tab, overviewMonth, previousMonthlyRange, account, displayCurrency]);
  if (!s || !index)
    return (
      <main className="loading">
        <Leaf size={36} />
        <h1>MoneyStat</h1>
        <p>{error || "Открываем ваши финансы…"}</p>
      </main>
    );
  const state = s;
  const { total, groups, gradient, net } = overview ?? { total: { income: 0, expense: 0 }, groups: [], gradient: "", net: 0 };
  const { current: monthlyCurrent, previous: monthlyPrevious } = comparison;
  function toggleHistoryGroup(key: string) {
    setToggledHistoryGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function openAccountOverview(accountId: string) {
    setAccount(accountId);
    setTab("overview");
    window.scrollTo(0, 0);
  }
  function open(m: Modal) {
    if (!spaceReady || ((m === "account" || m === "transfer") && !canManage)) { setError("Это действие доступно только главе семьи после загрузки данных."); return; }
    setEditingEntry(null);
    setError("");
    setQuickAccountId(null);
    setModal(m);
  }
  function openForAccount(kind: "expense" | "income", accountId: string) {
    if (!spaceReady) return;
    setEditingEntry(null);
    setError("");
    setQuickAccountId(accountId);
    setModal(kind);
  }
  async function remove(e: Entry) {
    if (!canEdit(e)) return;
    if (confirm("Удалить операцию? Балансы счетов будут пересчитаны."))
      await mutate((st) => {
        st.entries = st.entries.filter((x) => x.id !== e.id);
      });
  }
  async function backup() {
    try {
      const data = JSON.stringify(state, null, 2),
        name = `moneystat-${today()}.json`;
      if (Capacitor.isNativePlatform()) {
        const file = await Filesystem.writeFile({
          path: name,
          data,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: "Резервная копия MoneyStat",
          url: file.uri,
        });
      } else {
        const blob = new Blob([data], { type: "application/json" }),
          url = URL.createObjectURL(blob),
          a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setNotice(
        "Резервная копия подготовлена. Сохраните файл в безопасном месте.",
      );
    } catch {
      setError("Не удалось экспортировать копию. Попробуйте ещё раз.");
    }
  }
  async function importFile(file?: File) {
    if (!canManage) { setError("Восстанавливать семейную базу может только глава семьи."); return; }
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error("Файл больше 10 МБ.");
      const value = JSON.parse(await file.text());
      if (
        !confirm(
          "Заменить все текущие данные резервной копией? Сначала сохраните экспорт.",
        )
      )
        return;
      setS(await restore(value));
      setAccount("all");
      setDisplayMode("account");
      setCategory("all");
      setNotice("Резервная копия восстановлена.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось прочитать файл.");
    }
  }
  return (
    <div className="app">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(e) => e.preventDefault()}>
          <span>
            <Leaf size={23} />
          </span>
          MoneyStat<span className="brand-dot">.</span>
        </a>
        <div className="sidebar-label">{syncSession?.space ? "СЕМЕЙНЫЕ ФИНАНСЫ" : "ЛИЧНЫЕ ФИНАНСЫ"}</div>
        <nav>
          {[
            ["overview", "Обзор", ChartPie],
            ["analytics", "Аналитика", BarChart3],
            ["accounts", "Счета", Wallet],
            ["settings", "Настройки", Settings],
          ].map(([key, label, Icon]) => {
            const I = Icon as LucideIcon;
            return (
              <button
                key={key as string}
                className={tab === key ? "active" : ""}
                onClick={() => setTab(key as string)}
              >
                <I size={21} />
                <span>{label as string}</span>
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <span className="offline-dot" /> {syncSession ? "Локальная копия и автообмен" : "На этом устройстве"}
          <p>Ваши деньги. Ваша ясность.</p>
        </div>
      </aside>
      <main className="main">
        <header>
          <div>
            <div className="eyebrow">ВАШ ФИНАНСОВЫЙ ДНЕВНИК</div>
            <h1>
              {tab === "overview"
                ? "Деньги под контролем"
                : tab === "analytics"
                  ? "Аналитика расходов"
                : tab === "accounts"
                  ? "Мои счета"
                  : "Всё по-вашему"}
            </h1>
            <p className="subtitle">
              {tab === "overview"
                ? "Маленькие привычки. Большие возможности."
                : tab === "analytics"
                  ? "Куда уходят деньги, как часто и что меняется."
                : tab === "accounts"
                  ? "Каждому счёту — своя валюта."
                  : "Категории, курсы и резервные копии."}
            </p>
          </div>
          <span className="local-badge">
            <span className="offline-dot" /> {syncSession ? "Автообмен" : "Без аккаунта"}
          </span>
        </header>
        <p className="space-label">{syncSession?.space ? `Семья: ${syncSession.space.name} · ${familyMember ? "участник" : "глава"}` : syncSession ? "Личные счета" : "На этом устройстве · без синхронизации"}{!spaceReady && " · ожидается первая загрузка"}</p>
        {spaceNotice && <p className="account-notice sync-warning" role="note">{spaceNotice}</p>}
        {(syncStatus || accountNotice) && <p className={`account-notice${/офлайн|Нужен повторный|Подтвердите|не могут|не выполнен/.test(syncStatus) ? " sync-warning" : ""}`} role="note" aria-live="polite">{syncStatus || accountNotice}</p>}
        {syncSession && <FinancialSync session={syncSession} onStatus={setSyncStatus} />}
        {error && (
          <div role="alert" className="alert">
            {error}
            <button aria-label="Закрыть ошибку" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {notice && (
          <div role="status" className="notice">
            {notice}
            <button
              aria-label="Закрыть уведомление"
              onClick={() => setNotice("")}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {canManage && <MonthlyPayments profile={profileKey} actor={syncSession?.user.id}
          state={s} visible={tab === "accounts"} onNotice={setNotice} />}
        {tab === "analytics" && <Analytics state={s} />}
        {tab === "overview" && (
          <>
            <section className="toolbar">
              <div className="period">
                <select aria-label="Период" value={periodMode} onChange={(e) => {
                  setPeriodMode(e.target.value);
                  if (e.target.value === "month") setMonth(day.slice(0, 7));
                  else setDay(day.startsWith(month) ? day : month + "-01");
                }}>
                  <option value="month">Месяц</option>
                  <option value="day">День</option>
                </select>
                <button aria-label={periodMode === "day" ? "Предыдущий день" : "Предыдущий месяц"} onClick={() => shift(-1)}>
                  <ChevronLeft size={20} />
                </button>
                <label>
                  <span className="sr-only">{periodMode === "day" ? "День" : "Месяц"}</span>
                  <input
                    ref={periodInput}
                    type={periodMode === "day" ? "date" : "month"}
                    value={periodMode === "day" ? day : month}
                    onChange={(e) => e.target.value && (periodMode === "day" ? setDay(e.target.value) : setMonth(e.target.value))}
                  />
                </label>
                <button aria-label={periodMode === "day" ? "Следующий день" : "Следующий месяц"} onClick={() => shift(1)}>
                  <ChevronRight size={20} />
                </button>
              </div>
              <select
                aria-label="Фильтр счетов"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                <option value="all">Все счета</option>
                {s.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
              </select>
              <select aria-label="Валюта отображения" value={displayMode} onChange={(e) => setDisplayMode(e.target.value)}>
                <option value="account">Валюта счёта</option>
                {Object.keys(s.rates).map((code) => <option key={code} value={code}>{code}</option>)}
              </select>
            </section>
            <section className="summary">
              <div className="balance-card">
                <div className="eyebrow">ОБЩИЙ БАЛАНС СЕЙЧАС</div>
                <strong>{fmt(net, displayCurrency)}</strong>
                <span>
                  {account === "all"
                    ? `${s.accounts.length} счёт(а)`
                    : "Выбранный счёт"}{" "}
                  · {displayCurrency} по текущему курсу
                </span>
                <Wallet className="watermark" size={100} />
              </div>
              <div className="stat-card">
                <span className="stat-icon income">
                  <ArrowDownLeft />
                </span>
                <div>
                  <p>Доходы за {periodMode === "day" ? "день" : "месяц"}</p>
                  <strong className="green">{fmt(total.income, displayCurrency)}</strong>
                </div>
              </div>
              <div className="stat-card">
                <span className="stat-icon expense">
                  <ArrowUpRight />
                </span>
                <div>
                  <p>Расходы за {periodMode === "day" ? "день" : "месяц"}</p>
                  <strong>{fmt(total.expense, displayCurrency)}</strong>
                </div>
              </div>
            </section>
            <section className="overview-grid">
              <div className={"panel chart-panel" + (expensePanelExpanded ? "" : " collapsed")}>
                <div className="panel-heading chart-panel-heading">
                  <h2>
                    <button type="button" className="overview-panel-toggle" aria-expanded={expensePanelExpanded}
                      aria-controls="overview-expenses-content" onClick={() => {
                        setExpensePanelExpanded(expanded => !expanded);
                        setHoverCategory(null);
                      }}>
                      <span className="overview-panel-title">Куда уходят деньги</span>
                      {!expensePanelExpanded && <span className="chart-panel-total">{fmt(total.expense, displayCurrency)}</span>}
                      <ChevronDown size={20} aria-hidden="true" />
                    </button>
                  </h2>
                </div>
                <div id="overview-expenses-content" hidden={!expensePanelExpanded}>
                {expensePanelExpanded && <>
                <div className="chart-content">
                  <ExpenseDonut
                    key={periodMode}
                    current={{
                      label: periodMode === "day" ? new Date(day + "T12:00:00").toLocaleDateString("ru-RU") : monthName(month),
                      amount: fmt(total.expense, displayCurrency), gradient, count: groups.length,
                    }}
                    preview={periodMode === "month" ? direction => {
                      const next = shiftedMonth(month, direction);
                      const data = summarizeOverview(state, index, next, account, displayCurrency);
                      return { label: monthName(next), amount: fmt(data.total.expense, displayCurrency),
                        gradient: data.gradient, count: data.groups.length };
                    } : undefined}
                    onShift={direction => {
                      // Updating a focused month input can scroll it back into view.
                      periodInput.current?.blur();
                      setHoverCategory(null);
                      shift(direction);
                    }}
                    onLeave={() => setHoverCategory(null)}
                    onHover={(event) => {
                      if (event.pointerType === "touch") return;
                      const box = event.currentTarget.getBoundingClientRect();
                      const x = event.clientX - box.left - box.width / 2;
                      const y = event.clientY - box.top - box.height / 2;
                      if (Math.hypot(x, y) < box.width * 0.38) { setHoverCategory(null); return; }
                      const position = ((Math.atan2(x, -y) * 180 / Math.PI + 360) % 360) / 360;
                      let sum = 0;
                      const group = groups.find((g) => { sum += g.value / total.expense; return position < sum; });
                      setHoverCategory(group?.c.id ?? null);
                    }}
                  />
                  <div className="legend">
                    {groups.length ? (
                      groups.map((g) => (
                        <button
                          key={g.c.id}
                          onPointerEnter={(event) => { if (event.pointerType !== "touch") setHoverCategory(g.c.id); }}
                          onPointerLeave={(event) => { if (event.pointerType !== "touch") setHoverCategory(null); }}
                          onFocus={() => setHoverCategory(g.c.id)}
                          onBlur={() => setHoverCategory(null)}
                          aria-describedby={hoverCategory === g.c.id ? "category-comparison" : undefined}
                          className={category === g.c.id ? "selected" : ""}
                          onClick={() => {
                            setCategory(category === g.c.id ? "all" : g.c.id);
                            setHoverCategory(g.c.id);
                          }}
                        >
                          <span
                            className="category-icon"
                            style={{
                              color: g.c.color,
                              background: g.c.color + "18",
                            }}
                          >
                            <Symbol category={g.c} />
                          </span>
                          <span className="legend-name">
                            {g.c.name}
                            <small>
                              {Math.round((g.value / total.expense) * 100)}%
                              расходов
                            </small>
                          </span>
                          <b>{fmt(g.value, displayCurrency)}</b>
                        </button>
                      ))
                    ) : (
                      <div className="empty">
                        <ShoppingBasket size={32} />
                        <h3>Пока всё спокойно</h3>
                        <p>
                          Добавьте расход, и здесь появится
                          <br />
                          наглядная картина ваших трат.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
                {hovered && <div className="category-comparison" id="category-comparison" role="tooltip">
                  <b>{hovered.name} · {monthName(overviewMonth)}</b>
                  <span>{fmt(monthlyCurrent, displayCurrency)} · {changeText(monthlyCurrent, monthlyPrevious, displayCurrency)}</span>
                  <small>За {monthName(previousMonthlyRange.start.slice(0, 7))}: {fmt(monthlyPrevious, displayCurrency)}. Сравнение полных календарных месяцев по записанным расходам.</small>
                  {overviewMonth === today().slice(0, 7) && <small>Текущий месяц ещё не завершён.</small>}
                </div>}
                </>}
                </div>
                <div className="actions">
                  <button
                    className="expense-button"
                    onClick={() => open("expense")}
                  >
                    <Minus size={22} /> Расход
                  </button>
                  <button
                    className="income-button"
                    onClick={() => open("income")}
                  >
                    <Plus size={22} /> Доход
                  </button>
                  <button
                    className="transfer-button"
                    onClick={() => open("transfer")}
                    title="Перевод между счетами"
                  >
                    <ArrowLeftRight size={20} />
                    <span>Перевод</span>
                  </button>
                </div>
              </div>
              <div className="panel accounts-preview">
                <div className="panel-heading">
                  <h2>Мои счета</h2>
                  <button
                    aria-label="Добавить счёт"
                    onClick={() => open("account")}
                  >
                    <Plus size={20} />
                  </button>
                </div>
                {s.accounts.map((a) => (
                  <div className="account-mini" key={a.id}>
                    <span className="account-symbol">
                      <Wallet size={20} />
                    </span>
                    <div>
                      <b>{a.name}</b>
                      <small>{a.currency}</small>
                    </div>
                    <strong>{fmt(index.balances.get(a.id)!, a.currency)}</strong>
                  </div>
                ))}
                <button
                  className="text-button"
                  onClick={() => setTab("accounts")}
                >
                  Управлять счетами <ArrowUpRight size={16} />
                </button>
                <div className="tip">
                  <Leaf size={22} />
                  <p>
                    Ясность начинается с малого.
                    <br />
                    <b>Запишите сегодняшние расходы.</b>
                  </p>
                </div>
              </div>
            </section>
            <section className={"panel history" + (historyPanelExpanded ? "" : " collapsed")}>
              <div className="panel-heading history-panel-heading">
                <h2>
                  <button type="button" className="overview-panel-toggle" aria-expanded={historyPanelExpanded}
                    aria-controls="overview-history-content" onClick={() => setHistoryPanelExpanded(expanded => !expanded)}>
                    <span className="overview-panel-title">История операций <span className="count">{visible.length}</span></span>
                    <ChevronDown size={20} aria-hidden="true" />
                  </button>
                </h2>
                {historyPanelExpanded && <div className="history-controls"><label>Группировка <select aria-label="Группировка истории" value={historyGroup} onChange={(e) => setHistoryGroup(e.target.value as "date" | "category")}>
                  <option value="date">По датам</option><option value="category">По категориям</option>
                </select></label><select
                  aria-label="Фильтр категорий"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  <option value="all">Все категории</option>
                  {s.categories.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select></div>}
              </div>
              {!historyPanelExpanded && <div className="history-collapsed-totals">
                <div><small>Доходы</small><strong className="income-total">+{fmt(historyTotals.income, displayCurrency)}</strong></div>
                <div><small>Расходы</small><strong className="expense-total">−{fmt(historyTotals.expense, displayCurrency)}</strong></div>
              </div>}
              <div id="overview-history-content" hidden={!historyPanelExpanded}>
              {historyPanelExpanded && (visible.length ? (
                Array.from(historyGroups, ([key, group]) => {
                  const groupKey = `${historyGroup}:${key}`;
                  const expanded = historyGroup === "date" ? !toggledHistoryGroups.has(groupKey) : toggledHistoryGroups.has(groupKey);
                  const { totals: groupTotals, transferTotal } = group;
                  return <div className="history-group" key={groupKey}><h3><button type="button" className="history-group-toggle" aria-expanded={expanded} onClick={() => toggleHistoryGroup(groupKey)}><ChevronRight size={16} aria-hidden="true" className={expanded ? "expanded" : ""} /><span className="history-group-title">{group.label}<span className="count">{group.entries.length}</span></span><span className="history-group-totals">{groupTotals.expense > 0 && <span className="expense-total">−{fmt(groupTotals.expense, displayCurrency)}</span>}{groupTotals.income > 0 && <span className="income-total">+{fmt(groupTotals.income, displayCurrency)}</span>}{transferTotal > 0 && <span>Переводы: {fmt(transferTotal, displayCurrency)}</span>}</span></button></h3>{expanded && group.entries.map((e) => {
                  const source = index.accounts.get(e.accountId)!,
                    target = e.toId ? index.accounts.get(e.toId) : undefined,
                    contextual =
                      selectedAccount && target?.id === selectedAccount.id
                        ? target
                        : source,
                    amount =
                      selectedAccount && target?.id === selectedAccount.id
                        ? e.received!
                        : e.amount,
                    c = e.categoryId ? index.categories.get(e.categoryId) : undefined,
                    to = target;
                  return (
                    <div className="entry" key={e.id}>
                      <span
                        className="category-icon"
                        style={{
                          color: c?.color ?? "#609a84",
                          background: (c?.color ?? "#609a84") + "18",
                        }}
                      >
                        {e.kind === "transfer" ? (
                          <ArrowLeftRight size={22} />
                        ) : (
                          <Symbol category={c} />
                        )}
                      </span>
                      <div className="entry-name">
                        <div className="entry-heading">
                          <b>{e.kind === "transfer" ? "Перевод" : c?.name}</b>
                          <time dateTime={e.date}>
                            {operationDate(e.date)}
                          </time>
                        </div>
                        <small>
                          {source.name}
                          {to ? ` → ${to.name}` : ""}
                          {e.externalId?.startsWith("monthly:") && " · Автоплатёж"}
                          {e.note ? ` · ${e.note}` : ""}
                        </small>
                        {syncSession?.space && <small>Автор: {syncSession.space.members.find((member) => member.userId === permissions.authors[e.id])?.displayName ?? (permissions.authors[e.id] ? `участник ${permissions.authors[e.id].slice(0, 8)}` : "глава семьи")}</small>}
                      </div>
                      <div
                        className={
                          "entry-amount " + (e.kind === "income" ? "green" : "")
                        }
                      >
                        <b>
                          {e.kind === "income"
                            ? "+"
                            : e.kind === "expense"
                              ? "−"
                              : ""}
                          {fmt(
                            displayMode !== "account"
                              ? convert(s, amount, contextual.currency, displayCurrency)
                              : amount,
                            displayMode !== "account" ? displayCurrency : contextual.currency,
                          )}
                        </b>
                        {to && displayMode === "account" && contextual.id === source.id && (
                          <small>→ {fmt(e.received!, to.currency)}</small>
                        )}
                      </div>
                      <div className="entry-actions">{canEdit(e) && <button aria-label="Редактировать операцию" onClick={() => { setEditingEntry(e); setModal(e.kind); setError(""); }}><Pencil size={17} /></button>}
                      <button
                        className="delete"
                        disabled={!canEdit(e)}
                        aria-label="Удалить операцию"
                        onClick={() => remove(e)}
                      >
                        <Trash2 size={17} />
                      </button>
                      </div>
                    </div>
                  );
                })}</div>;
                })
              ) : (
                <div className="history-empty">
                  Здесь будет ваша история.
                  <span>Добавьте операцию или выберите другой месяц.</span>
                </div>
              ))}
              </div>
            </section>
          </>
        )}
        {tab === "accounts" && (
          <>
            <div className="section-actions">
              <button className="primary" disabled={!canManage} onClick={() => open("account")}>
                <Plus size={18} /> Новый счёт
              </button>
              <button disabled={!canManage} onClick={() => open("transfer")}>
                <ArrowLeftRight size={18} /> Перевод
              </button>
            </div>
            <div className="account-grid">
              {s.accounts.map((a) => (
                <section className="panel account-card" key={a.id} onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest("button, label, select, input, a")) return;
                  openAccountOverview(a.id);
                }}>
                  <Wallet />
                  <span className="currency-tag">{a.currency}</span>
                  <div className="account-title">
                    <h2><button type="button" className="account-open" title="Открыть обзор счёта" onClick={() => openAccountOverview(a.id)}>{a.name}</button></h2>
                    {canManage && <button type="button" className="account-rename" aria-label="Переименовать счёт" title="Переименовать счёт" disabled={busy} onClick={async () => { const name = prompt("Новое название счёта", a.name)?.trim(); if (name && name !== a.name) await mutate((state) => { state.accounts.find((item) => item.id === a.id)!.name = name; }); }}><Pencil size={17} aria-hidden="true" /></button>}
                  </div>
                  <small>Владелец: {syncSession?.space ? syncSession.space.members.find((member) => member.userId === syncSession.space?.ownerId)?.displayName ?? "глава семьи" : syncSession?.user.displayName ?? "вы"}</small>
                  <label>
                    Валюта счёта
                    <select aria-label={`Валюта счёта ${a.name}`} value={a.currency} disabled={busy || !canManage} onChange={async (e) => {
                      const currency = e.target.value;
                      if (currency === a.currency) return;
                      if (!confirm(`Изменить валюту счёта «${a.name}» с ${a.currency} на ${currency}? Начальный баланс и все суммы операций этого счёта будут пересчитаны по текущему курсу. Суммы других счетов не изменятся.`)) return;
                      await mutate((st) => changeAccountCurrency(st, a.id, currency));
                    }}>
                      {Object.keys(s.rates).map((code) => <option key={code}>{code}</option>)}
                    </select>
                  </label>
                  <strong>{fmt(index.balances.get(a.id)!, a.currency)}</strong>
                  <p>Начальный баланс: {fmt(a.opening, a.currency)}</p>
                  <div className="account-card-bottom"><small>В сводке: {fmt(rub(s, index.balances.get(a.id)!, a.currency))}</small>
                    <div className="account-quick-actions">
                      <button type="button" aria-label={`Добавить расход со счёта ${a.name}`} title="Добавить расход" onClick={() => openForAccount("expense", a.id)}><Minus size={20} /></button>
                      <button type="button" aria-label={`Добавить доход на счёт ${a.name}`} title="Добавить доход" onClick={() => openForAccount("income", a.id)}><Plus size={20} /></button>
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
        {tab === "settings" && (
          <div className="settings-grid">
            <Appearance />
            {accountPanel}
            <section className="panel">
              <div className="panel-heading">
                <h2>Курсы валют</h2>
                <span>БАЗА: RUB</span>
              </div>
              <p className="help">
                Стоимость одной единицы валюты в рублях. Начальные USD 90 и EUR
                100 — условные: установите свои курсы. Сводка пересчитывается по
                текущим курсам; суммы операций не меняются.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!canManage) return;
                  const f = new FormData(e.currentTarget),
                    code = String(f.get("currency")).trim().toUpperCase(),
                    rate = Number(String(f.get("rate")).replace(",", "."));
                  if (
                    !/^[A-Z]{3}$/.test(code) ||
                    code === "RUB" ||
                    !Number.isFinite(rate) ||
                    rate <= 0 ||
                    rate > 1e6
                  ) {
                    setError(
                      "Укажите трёхбуквенный код валюты (кроме RUB) и положительный курс до 1 000 000.",
                    );
                    return;
                  }
                  if (
                    await mutate((st) => {
                      st.rates[code] = rate;
                    })
                  )
                    setNotice("Курс сохранён.");
                }}
              >
                <div className="rate-list">
                  {Object.entries(s.rates).map(([code, rate]) => (
                    <div key={code}>
                      <b>{code}</b>
                      <span>{rate.toLocaleString("ru-RU")} ₽</span>
                    </div>
                  ))}
                </div>
                <div className="form-row">
                  <label>
                    Код валюты
                    <input
                      name="currency"
                      placeholder="USD"
                      required
                      maxLength={3}
                    />
                  </label>
                  <label>
                    Курс к рублю
                    <input
                      name="rate"
                      placeholder="90,00"
                      inputMode="decimal"
                      required
                    />
                  </label>
                </div>
                <button className="primary" disabled={busy || !canManage}>
                  Сохранить курс
                </button>
              </form>
            </section>
            <section className="panel">
              <div className="panel-heading">
                <h2>Резервная копия</h2>
                <Download size={20} />
              </div>
              <p className="help">
                Экспортируется текущее пространство. Сохраняйте копию
                перед переустановкой приложения. Файл содержит все счета,
                операции, категории и курсы без шифрования.
              </p>
              <div className="backup-buttons">
                <button onClick={backup}>
                  <Download size={18} /> Экспорт JSON
                </button>
                <label className="file-button">
                  <Upload size={18} /> Восстановить
                  <input
                    type="file"
                    disabled={!canManage}
                    accept=".json,application/json"
                    onChange={(e) => {
                      void importFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              <p className="help">
                {syncSession ? "После разрешения загрузки каждое сохранение запускает синхронизацию с сервером." :
                  "Данные хранятся только на этом устройстве. Сохраните JSON-копию перед удалением приложения или очисткой данных."}
              </p>
            </section>
            {canManage && <HistoryImport backup={backup} replace={async (value) => {
              setS(await restore(value));
              setAccount("all"); setCategory("all"); setDisplayMode("account"); setHoverCategory(null);
              setError(""); setPeriodMode("month");
              const latest = value.entries.map((e) => e.date).sort().at(-1) ?? today();
              setMonth(latest.slice(0, 7)); setDay(latest);
              setNotice(`История Monefy импортирована. Все данные заменены: ${value.accounts.length} счетов, ${value.entries.length} операций.`);
            }} />}
            {emailVerified && !syncSession?.space && <TelegramSync key={state.accounts[0]?.id} state={s} apply={mutate} />}
            <section className="panel categories-panel">
              <div className="panel-heading">
                <h2>Ваши категории</h2>
                <button onClick={() => open("category")}>
                  <Plus size={18} /> Добавить
                </button>
              </div>
              {(["expense", "income"] as const).map((kind) => (
                <div key={kind}>
                  <h3 className="eyebrow">
                    {kind === "expense" ? "РАСХОДЫ" : "ДОХОДЫ"}
                  </h3>
                  <div className="category-chips">
                    {s.categories
                      .filter((c) => c.kind === kind)
                      .map((c) => (
                        <span key={c.id} style={{ color: c.color }}>
                          <Symbol category={c} />
                          {c.name}
                          {canManage && <><button aria-label={`Переименовать категорию ${c.name}`} onClick={async () => {
                            const name = prompt("Новое название категории", c.name)?.trim();
                            if (!name || name === c.name) return;
                            await mutate((state) => {
                              if (state.categories.some((item) => item.id !== c.id && item.kind === c.kind && item.name.toLowerCase() === name.toLowerCase())) throw Error("Такая категория уже есть.");
                              state.categories.find((item) => item.id === c.id)!.name = name;
                            });
                          }}><Pencil size={13} /></button><button aria-label={`Удалить категорию ${c.name}`} onClick={async () => {
                            if (!confirm(`Удалить категорию «${c.name}»? Операции сохранятся в категории «Другое» соответствующего типа.`)) return;
                            await mutate((state) => {
                              let replacement = state.categories.find((item) => item.id !== c.id && item.kind === c.kind && item.name.trim().toLowerCase() === "другое");
                              if (!replacement) { replacement = { id: id(), name: "Другое", kind: c.kind, color: "#a2aaa5", icon: "other" }; state.categories.push(replacement); }
                              for (const entry of state.entries) if (entry.categoryId === c.id) entry.categoryId = replacement.id;
                              state.categories = state.categories.filter((item) => item.id !== c.id);
                            });
                          }}><Trash2 size={13} /></button></>}
                        </span>
                      ))}
                  </div>
                </div>
              ))}
            </section>
          </div>
        )}
        <footer>
          MoneyStat <span>Место для спокойных финансов</span>
        </footer>
      </main>
      {modal && (
        <Editor
          kind={modal}
          existingEntry={editingEntry ?? undefined}
          initialAccountId={quickAccountId ?? selectedAccount?.id}
          focusAmount={widgetEditor}
          initialDate={periodMode === "day" ? day : today()}
          state={s}
          busy={busy}
          error={error}
          close={() => { setWidgetEditor(false); setModal(null); }}
          save={async (fn) => {
            if (await mutate(fn)) { setWidgetEditor(false); setModal(null); }
          }}
        />
      )}
    </div>
  );
}
function Editor({
  kind,
  existingEntry,
  initialAccountId,
  focusAmount,
  initialDate,
  state,
  busy,
  error,
  close,
  save,
}: {
  kind: Exclude<Modal, null>;
  existingEntry?: Entry;
  initialAccountId?: string;
  focusAmount?: boolean;
  initialDate: string;
  state: State;
  busy: boolean;
  error: string;
  close: () => void;
  save: (fn: (s: State) => void) => Promise<void>;
}) {
  const [from, setFrom] = useState(existingEntry?.accountId ?? initialAccountId ?? state.accounts[0].id),
    [to, setTo] = useState(existingEntry?.toId ?? state.accounts.find((a) => a.id !== (initialAccountId ?? state.accounts[0].id))?.id ?? ""),
    [amount, setAmount] = useState(existingEntry ? (existingEntry.amount / 100).toFixed(2) : ""),
    [newCategory, setNewCategory] = useState(false),
    [newName, setNewName] = useState(""),
    [icon, setIcon] = useState("other"),
    [color, setColor] = useState("#65a88c"),
    [catKind, setCatKind] = useState<"expense" | "income">("expense"),
    [cat, setCat] = useState(
      existingEntry?.categoryId ?? state.categories.find((c) => c.kind === kind)?.id ?? "",
    ),
    [localError, setLocalError] = useState("");
  const source = state.accounts.find((a) => a.id === from) ?? state.accounts[0],
    target = state.accounts.find((a) => a.id === to),
    cross = kind === "transfer" && target?.currency !== source.currency;
  let suggested = "";
  try {
    if (target)
      suggested = (
        Math.round(
          (money(amount) * state.rates[source.currency]) /
            state.rates[target.currency],
        ) / 100
      ).toFixed(2);
  } catch {
    /* Waiting for a valid amount. */
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const dialog = document.querySelector("dialog");
    dialog?.showModal();
    if (focusAmount) dialog?.querySelector<HTMLInputElement>(".amount-input input")?.focus();
    return () => previous?.focus();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocalError("");
    const f = new FormData(e.currentTarget);
    try {
      if (kind === "account") {
        const a = {
          id: id(),
          name: String(f.get("name")).trim(),
          currency: String(f.get("currency")),
          opening: money(String(f.get("opening")), true),
        };
        await save((s) => {
          s.accounts.push(a);
        });
      } else if (kind === "category") {
        const c: Category = {
          id: id(),
          name: String(f.get("name")).trim(),
          kind: catKind,
          color,
          icon,
        };
        await save((s) => {
          if (
            s.categories.some(
              (x) =>
                x.kind === c.kind &&
                x.name.toLowerCase() === c.name.toLowerCase(),
            )
          )
            throw Error("Такая категория уже есть.");
          s.categories.push(c);
        });
      } else {
        const created: Category | undefined = newCategory && kind !== "transfer"
          ? { id: id(), name: newName.trim(), kind, color, icon } : undefined;
        const entry: Entry = {
          id: existingEntry?.id ?? id(),
          kind,
          accountId: from,
          amount: money(amount),
          date: String(f.get("date")),
          note: String(f.get("note")).trim(),
          ...(kind === "transfer"
            ? {
                toId: to,
                received: cross
                  ? money(String(f.get("received")))
                  : money(amount),
              }
            : { categoryId: created?.id ?? cat }),
        };
        await save((s) => {
          if (created) {
            if (!created.name) throw Error("Введите название категории.");
            if (s.categories.some((c) => c.kind === created.kind && c.name.toLowerCase() === created.name.toLowerCase()))
              throw Error("Такая категория уже есть.");
            s.categories.push(created);
          }
          if (existingEntry) {
            const index = s.entries.findIndex((item) => item.id === existingEntry.id);
            if (index < 0) throw Error("Операция уже удалена. Обновите данные.");
            s.entries[index] = { ...entry, ...(existingEntry.externalId ? { externalId: existingEntry.externalId } : {}) };
          } else s.entries.push(entry);
        });
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Проверьте поля.");
    }
  }
  const titles = {
    expense: "Новый расход",
    income: "Новый доход",
    transfer: "Перевод между счетами",
    account: "Новый счёт",
    category: "Новая категория",
  };
  return (
    <dialog
      className="modal"
      onClick={(e) => {
        if (busy || e.target !== e.currentTarget) return;
        const bounds = e.currentTarget.getBoundingClientRect();
        if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="modal-heading">
        <div>
          <div className="eyebrow">MONEYSTAT</div>
          <h2>{existingEntry ? "Редактирование операции" : titles[kind]}</h2>
        </div>
        <button
          type="button"
          disabled={busy}
          aria-label="Закрыть"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <form onSubmit={submit} onKeyDown={(e) => {
        // iOS Done/Return should dismiss the keyboard, not submit an
        // incomplete operation or focus its first invalid field.
        if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement
          && (e.target.type === "search" || (kind !== "account" && kind !== "category" && ["text", "number", "tel"].includes(e.target.type)))) {
          e.preventDefault();
          e.target.blur();
        }
      }}>
        {(localError || error) && (
          <p className="alert" role="alert">
            {localError || error}
          </p>
        )}
        {kind === "account" ? (
          <>
            <label>
              Название счёта
              <input
                name="name"
                placeholder="Например, Карта для покупок"
                required
                maxLength={80}
                autoFocus
              />
            </label>
            <label>
              Валюта
              <select name="currency" aria-label="Валюта">
                {Object.keys(state.rates).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <p className="help">
              Новые валюты добавляются в настройках курсов. Валюту счёта
              можно изменить во вкладке «Счета» с пересчётом его сумм.
            </p>
            <label>
              Начальный баланс
              <input
                name="opening"
                defaultValue="0"
                inputMode="decimal"
                required
              />
            </label>
          </>
        ) : kind === "category" ? (
          <>
            <label>
              Название
              <input name="name" required maxLength={80} autoFocus />
            </label>
            <label>
              Тип
              <select
                value={catKind}
                onChange={(e) => setCatKind(e.target.value as typeof catKind)}
              >
                <option value="expense">Расход</option>
                <option value="income">Доход</option>
              </select>
            </label>
            <CategoryAppearance icon={icon} color={color} onIcon={setIcon} onColor={setColor} />
          </>
        ) : (
          <>
            <label className="amount-input">
              Сумма · {source.currency}
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0,00"
                inputMode="decimal"
                enterKeyHint="done"
                required
              />
            </label>
            <label>
              {kind === "transfer" ? "Со счёта" : "Счёт"}
              <select value={from} onChange={(e) => setFrom(e.target.value)}>
                {state.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
              </select>
            </label>
            {kind === "transfer" ? (
              <>
                <label>
                  На счёт
                  <select
                    required
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  >
                    <option value="" disabled>
                      Выберите счёт
                    </option>
                    {state.accounts
                      .filter((a) => a.id !== from)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} · {a.currency}
                        </option>
                      ))}
                  </select>
                </label>
                {state.accounts.length < 2 && (
                  <p className="help">Для перевода создайте второй счёт.</p>
                )}
                {cross && target && (
                  <label>
                    Зачислить · {target.currency}
                    <input
                      key={`${suggested}-${to}`}
                      name="received"
                      defaultValue={existingEntry?.received !== undefined ? (existingEntry.received / 100).toFixed(2) : suggested}
                      inputMode="decimal"
                      required
                    />
                    <small>
                      По текущему курсу: {suggested || "—"}. Можно изменить
                      вручную.
                    </small>
                  </label>
                )}
                <p className="help">
                  Перевод изменит два баланса и не попадёт в доходы или расходы.
                </p>
              </>
            ) : (
              <fieldset>
                <legend>Категория</legend>
                <div className="category-picker">
                  {state.categories
                    .filter((c) => c.kind === kind)
                    .map((c) => (
                      <button
                        type="button"
                        className={!newCategory && cat === c.id ? "chosen" : ""}
                        key={c.id}
                        onClick={() => { setCat(c.id); setNewCategory(false); }}
                        aria-pressed={!newCategory && cat === c.id}
                      >
                        <span style={{ color: c.color }}>
                          <Symbol category={c} />
                        </span>
                        {c.name}
                      </button>
                    ))}
                  <button type="button" className={`new-category-tile${newCategory ? " chosen" : ""}`} aria-pressed={newCategory} aria-expanded={newCategory} onClick={() => setNewCategory(!newCategory)}>
                    <span><Plus size={22} /></span>
                    Создать категорию
                  </button>
                </div>
                {newCategory && <div className="inline-category">
                  <label>Название новой категории<input value={newName} onChange={(e) => setNewName(e.target.value)} enterKeyHint="done" required maxLength={80} /></label>
                  <CategoryAppearance icon={icon} color={color} onIcon={setIcon} onColor={setColor} />
                  <p className="help">Категория будет сохранена вместе с {kind === "income" ? "доходом" : "расходом"}.</p>
                </div>}
              </fieldset>
            )}
            <label>Заметка<input name="note" enterKeyHint="done" placeholder="Необязательно" defaultValue={existingEntry?.note ?? ""} maxLength={300} /></label>
            <label>Дата<input name="date" type="date" defaultValue={existingEntry?.date ?? initialDate} required /></label>
          </>
        )}
        <button
          className="primary submit"
          disabled={busy || (kind === "transfer" && state.accounts.length < 2)}
        >
          <Check size={19} />
          {busy ? "Сохраняем…" : "Сохранить"}
        </button>
      </form>
    </dialog>
  );
}
