import { convert, type Entry, type State } from "./model";

const longDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const shortDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });

export function operationDate(date: string) {
  return shortDate.format(new Date(date + "T12:00:00")).replace(/\.$/, "");
}

// Index the snapshot once, including balances for every account in one pass.
export function indexOverview(s: State) {
  const accounts = new Map(s.accounts.map(a => [a.id, a]));
  const categories = new Map(s.categories.map(c => [c.id, c]));
  const balances = new Map(s.accounts.map(a => [a.id, a.opening]));
  for (const e of s.entries) {
    balances.set(e.accountId, balances.get(e.accountId)! + (e.kind === "income" ? e.amount : -e.amount));
    if (e.kind === "transfer") balances.set(e.toId!, balances.get(e.toId!)! + e.received!);
  }
  return { accounts, categories, balances };
}

export type OverviewIndex = ReturnType<typeof indexOverview>;

export function summarizeOverview(s: State, index: OverviewIndex, period: string, accountId: string, currency: string) {
  const filtered: Entry[] = [];
  const total = { income: 0, expense: 0 };
  const expenses = new Map<string, number>();
  for (const e of s.entries) {
    if (!e.date.startsWith(period) || (accountId !== "all" && e.accountId !== accountId && e.toId !== accountId)) continue;
    filtered.push(e);
    if (e.kind === "transfer") continue;
    const value = convert(s, e.amount, index.accounts.get(e.accountId)!.currency, currency);
    total[e.kind] += value;
    if (e.kind === "expense") expenses.set(e.categoryId!, (expenses.get(e.categoryId!) ?? 0) + value);
  }
  const groups = s.categories.filter(c => c.kind === "expense")
    .map(c => ({ c, value: expenses.get(c.id) ?? 0 }))
    .filter(g => g.value > 0)
    .sort((a, b) => b.value - a.value);
  let cumulative = 0;
  const gradient = groups.map(g => {
    const start = cumulative;
    cumulative += g.value / total.expense * 100;
    return `${g.c.color} ${start}% ${cumulative}%`;
  }).join(",");
  const selected = index.accounts.get(accountId);
  const net = selected
    ? convert(s, index.balances.get(selected.id)!, selected.currency, currency)
    : s.accounts.reduce((sum, a) => sum + convert(s, index.balances.get(a.id)!, a.currency, currency), 0);
  return { filtered, total, groups, gradient, net };
}

type HistoryGroup = { label: string; entries: Entry[]; totals: { expense: number; income: number }; transferTotal: number };

export function groupHistory(s: State, index: OverviewIndex, visible: Entry[], mode: "date" | "category", accountId: string, currency: string) {
  const groups = new Map<string, HistoryGroup>();
  for (const e of visible) {
    const key = mode === "date" ? e.date : e.kind === "transfer" ? "transfer" : e.categoryId!;
    let group = groups.get(key);
    if (!group) {
      const label = mode === "date" ? longDate.format(new Date(e.date + "T12:00:00"))
        : e.kind === "transfer" ? "Переводы" : index.categories.get(e.categoryId!)?.name ?? "Категория";
      group = { label, entries: [], totals: { expense: 0, income: 0 }, transferTotal: 0 };
      groups.set(key, group);
    }
    group.entries.push(e);
    if (e.kind === "transfer") {
      const isTarget = index.accounts.get(accountId)?.id === e.toId;
      const contextual = index.accounts.get(isTarget ? e.toId! : e.accountId)!;
      group.transferTotal += convert(s, isTarget ? e.received! : e.amount, contextual.currency, currency);
    } else {
      group.totals[e.kind] += convert(s, e.amount, index.accounts.get(e.accountId)!.currency, currency);
    }
  }
  return groups;
}

// Reuse the same converted subtotals as the history groups, including the
// current filters but excluding internal transfers from income and expense.
export function sumHistoryGroups(groups: ReadonlyMap<string, HistoryGroup>) {
  const totals = { income: 0, expense: 0 };
  for (const group of groups.values()) {
    totals.income += group.totals.income;
    totals.expense += group.totals.expense;
  }
  return totals;
}
