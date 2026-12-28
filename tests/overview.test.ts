import { expect, it } from "vitest";
import { balance, convert, initialState, totals, validate, type Entry } from "../src/model";
import { groupHistory, indexOverview, operationDate, sumHistoryGroups, summarizeOverview } from "../src/overviewModel";

it("не добавляет положительный или отрицательный остаток к обороту месяца", () => {
  for (const opening of [100000, -100000]) {
    const s = initialState();
    const accountId = s.accounts[0].id;
    s.accounts[0].opening = opening;
    const income = s.categories.find(c => c.kind === "income")!.id;
    const expense = s.categories.find(c => c.kind === "expense")!.id;
    s.entries = [
      { id: "old", kind: "income", accountId, categoryId: income, date: "2026-11-30", amount: 50000, note: "" },
      { id: "in", kind: "income", accountId, categoryId: income, date: "2026-12-01", amount: 12000, note: "" },
      { id: "out", kind: "expense", accountId, categoryId: expense, date: "2026-12-02", amount: 3000, note: "" },
    ];
    const result = summarizeOverview(s, indexOverview(s), "2026-12", accountId, "RUB");
    expect(result.total).toEqual({ income: 12000, expense: 3000 });
    expect(result.groups.reduce((sum, group) => sum + group.value, 0)).toBe(3000);
  }
});

it("сохраняет балансы, сводку и группировку в разных валютах, включая обе стороны перевода", () => {
  const s = initialState();
  const rub = s.accounts[0];
  rub.opening = 50000;
  s.accounts.push({ id: "usd", name: "USD", currency: "USD", opening: -100 });
  const expense = s.categories.find(c => c.kind === "expense")!.id;
  const income = s.categories.find(c => c.kind === "income")!.id;
  s.entries = [
    { id: "a", kind: "expense", accountId: rub.id, categoryId: expense, date: "2026-12-01", amount: 901, note: "" },
    { id: "b", kind: "expense", accountId: "usd", categoryId: expense, date: "2026-12-04", amount: 101, note: "" },
    { id: "c", kind: "income", accountId: "usd", categoryId: income, date: "2026-12-04", amount: 333, note: "" },
    { id: "d", kind: "transfer", accountId: rub.id, toId: "usd", date: "2026-12-03", amount: 9000, received: 99, note: "" },
    { id: "e", kind: "income", accountId: rub.id, categoryId: income, date: "2026-11-30", amount: 789, note: "" },
  ];
  validate(s);
  const before = structuredClone(s);
  const index = indexOverview(s);
  expect([...index.balances]).toEqual(s.accounts.map(a => [a.id, balance(s, a)]));
  for (const period of ["2026-12", "2026-12-04"]) {
    for (const accountId of ["all", rub.id, "usd"]) {
      for (const currency of ["RUB", "USD", "EUR"]) {
        const actual = summarizeOverview(s, index, period, accountId, currency);
        const entries = s.entries.filter(e => e.date.startsWith(period) && (accountId === "all" || e.accountId === accountId || e.toId === accountId));
        expect(actual.filtered).toEqual(entries);
        expect(actual.total).toEqual(totals(s, entries, currency));
        expect(actual.groups.reduce((sum, g) => sum + g.value, 0)).toBe(actual.total.expense);
        const accounts = s.accounts.filter(a => accountId === "all" || a.id === accountId);
        expect(actual.net).toBe(accounts.reduce((sum, a) => sum + convert(s, balance(s, a), a.currency, currency), 0));
        const visible = [...entries].sort((a, b) => b.date.localeCompare(a.date));
        for (const mode of ["date", "category"] as const) {
          const grouped = groupHistory(s, index, visible, mode, accountId, currency);
          expect(sumHistoryGroups(grouped)).toEqual(totals(s, visible, currency));
          const filtered = visible.filter(e => e.categoryId === expense);
          expect(sumHistoryGroups(groupHistory(s, index, filtered, mode, accountId, currency))).toEqual(totals(s, filtered, currency));
          expect([...grouped.values()].flatMap(g => g.entries).map(e => e.id).sort()).toEqual(entries.map(e => e.id).sort());
          for (const group of grouped.values()) {
            expect(group.totals).toEqual(totals(s, group.entries, currency));
            expect(group.transferTotal).toBe(group.entries.reduce((sum, e) => {
              if (e.kind !== "transfer") return sum;
              const to = accountId === e.toId;
              const a = s.accounts.find(a => a.id === (to ? e.toId : e.accountId))!;
              return sum + convert(s, to ? e.received! : e.amount, a.currency, currency);
            }, 0));
          }
        }
      }
    }
  }
  expect(operationDate("2026-12-04")).toBe("4 дек");
  expect(s).toEqual(before);
});

it("не теряет записи при расчёте и группировке 50 000 операций", () => {
  const s = initialState();
  const accountId = s.accounts[0].id;
  const categoryId = s.categories.find(c => c.kind === "expense")!.id;
  s.entries = Array.from({ length: 50000 }, (_, i): Entry => ({
    id: "entry-" + i, kind: "expense", accountId, categoryId, amount: 100 + i % 10, date: "2026-12-" + String(i % 31 + 1).padStart(2, "0"), note: "",
  }));
  const index = indexOverview(s);
  const summary = summarizeOverview(s, index, "2026-12", "all", "RUB");
  expect(summary.filtered).toHaveLength(50000);
  expect(summary.total).toEqual(totals(s, s.entries));
  expect(summary.net).toBe(balance(s, s.accounts[0]));
  const visible = [...summary.filtered].sort((a, b) => a.date === b.date ? 0 : a.date > b.date ? -1 : 1);
  const byCategory = groupHistory(s, index, visible, "category", "all", "RUB");
  const byDate = groupHistory(s, index, visible, "date", "all", "RUB");
  expect(byCategory.get(categoryId)?.entries).toHaveLength(50000);
  expect(byDate.size).toBe(31);
  expect([...byDate.values()].reduce((sum, group) => sum + group.entries.length, 0)).toBe(50000);
  expect([...byDate.values()].reduce((sum, group) => sum + group.totals.expense, 0)).toBe(summary.total.expense);
});

it("пустая свёрнутая история показывает нулевые доходы и расходы", () => {
  const s = initialState();
  const grouped = groupHistory(s, indexOverview(s), [], "category", "all", "RUB");
  expect(sumHistoryGroups(grouped)).toEqual({ income: 0, expense: 0 });
});
