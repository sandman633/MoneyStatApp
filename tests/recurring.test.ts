import { checkedRules, withRules } from "../server/src/monthlyRules";
import { mergeStates } from "../server/src/syncModel";
import "fake-indexeddb/auto";
import { beforeEach, expect, it } from "vitest";
import { initialState, totals, validate, balance } from "../src/model";
import { dueDate, firstMonth, nextMonth, postMonthly, type MonthlyRule } from "../src/recurring";
import { db, profileStore, runMonthly } from "../src/store";

const key = "device:v1";
const store = profileStore(undefined, key);
const rule: MonthlyRule = { id: "savings", kind: "transfer", accountId: "card", toId: "jar",
  currency: "RUB", targetCurrency: "RUB", amount: 125099, received: 125099, day: 6,
  note: "Отпуск", nextMonth: "2026-12", paused: false };

beforeEach(async () => {
  await db.data.clear(); await db.meta.clear();
  const state = initialState();
  state.accounts = [{ id: "card", name: "Карта", opening: 1000000, currency: "RUB" },
    { id: "jar", name: "Отпуск", opening: 0, currency: "RUB" }];
  await store.load(); await store.restore(state);
});

it("выбирает ближайшее число, включая сегодня, и учитывает високосный февраль", () => {
  expect(firstMonth("2026-12-06", 6)).toBe("2026-12");
  expect(firstMonth("2026-12-07", 6)).toBe("2027-01");
  expect(nextMonth("2027-09")).toBe("2027-10");
  expect(dueDate("2028-02", 31)).toBe("2028-02-29");
  expect(dueDate("2027-02", 29)).toBe("2027-02-28");
  expect(dueDate("2027-04", 31)).toBe("2027-04-30");
  expect(() => dueDate("2026-12", 0)).toThrow();
});

it("не начисляет заранее, догоняет пропуски без двойной записи при гонке и после удаления", async () => {
  expect((await runMonthly(key, undefined, "2026-12-05", { type: "save", rule })).count).toBe(0);
  const runs = await Promise.all([1, 2].map(() => runMonthly(key, undefined, "2027-02-09")));
  expect(runs.map(r => r.count).sort()).toEqual([0, 3]);
  const s = await store.load();
  expect(s.entries.map(e => e.date)).toEqual(["2026-12-06", "2027-01-06", "2027-02-06"]);
  expect(balance(s, s.accounts[1])).toBe(3 * rule.amount);
  expect(balance(s, s.accounts[0])).toBe(1000000 - 3 * rule.amount);
  expect(totals(s, s.entries)).toEqual(totals(s, []));
  expect(Object.keys(s).sort()).toEqual(["accounts", "categories", "entries", "rates", "version"]);
  await store.change(s => { s.entries.shift(); });
  expect((await runMonthly(key, undefined, "2027-02-10")).count).toBe(0);
  expect((await store.load()).entries).toHaveLength(2);
});

it("пауза пропускает месяцы, правка и удаление не меняют историю", async () => {
  const run = (date: string, action?: Parameters<typeof runMonthly>[3]) => runMonthly(key, undefined, date, action);
  let result = await run("2026-12-06", { type: "save", rule });
  result = await run("2026-12-06", { type: "pause", previous: result.rules[0] });
  expect((await run("2027-02-07")).count).toBe(0);
  result = await run("2027-02-07", { type: "resume", previous: result.rules[0] });
  expect(result.rules[0].nextMonth).toBe("2027-03");
  const previous = result.rules[0];
  await run("2027-02-07", { type: "save", previous, rule: { ...previous, amount: 500, received: 500 } });
  await expect(run("2027-02-07", { type: "remove", previous })).rejects.toThrow();
  result = await run("2027-03-06");
  await run("2027-03-06", { type: "remove", previous: result.rules[0] });
  expect((await run("2027-12-06")).rules).toEqual([]);
  expect((await store.load()).entries.map(e => e.amount)).toEqual([rule.amount, 500]);
});

it("проверяет валюту, принадлежность профилю, автора и разные виды операций", async () => {
  const s = await store.load();
  s.accounts[1].currency = "USD";
  await store.restore(s);
  await expect(runMonthly(key, undefined, "2026-12-06", { type: "save", rule })).rejects.toThrow();
  const other = profileStore("alice", "profile:alice");
  await other.load(); await other.restore(s);
  const otherRule = { ...rule, targetCurrency: "USD", received: 1000 };
  await runMonthly(other.key, "alice", "2026-12-06", { type: "save", rule: otherRule });
  expect((await other.access()).authors[(await other.load()).entries[0].id]).toBe("alice");
  expect((await store.load()).entries).toHaveLength(0);
  const rules = (["expense", "income"] as const).map(kind => ({
    ...rule, id: kind, kind, categoryId: s.categories.find(c => c.kind === kind)!.id,
  }));
  expect(postMonthly(s, [rule, ...rules], "2026-12-07").blocked).toHaveLength(1);
  expect(s.entries.map(e => e.kind)).toEqual(["expense", "income"]);
  validate(s);
});

it("ограничение баланса одной копилки не блокирует другие правила", async () => {
  const s = await store.load();
  s.accounts[1].opening = 1e12;
  const blocked = { ...rule };
  const income: MonthlyRule = { ...rule, id: "salary", kind: "income", categoryId: s.categories.find(c => c.kind === "income")!.id };
  const result = postMonthly(s, [blocked, income], "2026-12-06");
  expect(result.blocked).toHaveLength(1);
  expect(blocked.nextMonth).toBe("2026-12");
  expect(s.entries.map(e => e.kind)).toEqual(["income"]);
  validate(s);
});

it("устаревший запуск не восстанавливает удалённую запись и не меняет исправленную", async () => {
  const base = withRules(await store.load(), [rule]);
  const offline = structuredClone(base);
  postMonthly(offline, offline.monthlyRules!, "2026-12-06");
  const remote = structuredClone(offline);
  remote.entries[0].note = "Исправлено";
  expect(mergeStates(base, offline, remote).entries).toEqual(remote.entries);
  remote.entries = [];
  expect(mergeStates(base, offline, remote).entries).toHaveLength(0);
  expect(mergeStates(base, offline, withRules(base))).toEqual(withRules(base));
  const paused = withRules(base, [{ ...rule, paused: true }]);
  expect(mergeStates(base, offline, paused)).toEqual(paused);
  const updated = withRules(base, [{ ...rule, amount: 10, received: 10 }]);
  expect(mergeStates(base, offline, updated)).toEqual(updated);
});

it("разные правила с одинаковыми суммами независимы, повторные запуски не удваивают перевод", async () => {
  const base = withRules(await store.load(), [rule, { ...rule, id: "another" }]);
  const phone = structuredClone(base), desktop = structuredClone(base);
  postMonthly(phone, phone.monthlyRules!, "2027-02-06");
  postMonthly(desktop, desktop.monthlyRules!, "2027-01-06");
  for (const [left, right] of [[phone, desktop], [desktop, phone]]) {
    const merged = mergeStates(base, left, right);
    expect(merged.entries).toHaveLength(6);
    expect(balance(merged, merged.accounts[1])).toBe(6 * rule.received!);
    expect(merged.monthlyRules!.map(r => r.nextMonth)).toEqual(["2027-03", "2027-03"]);
    expect(postMonthly(merged, merged.monthlyRules!, "2027-02-06").added).toHaveLength(0);
  }
});

it("изменение расписания во время обмена сохраняется отдельно от State v1", async () => {
  const sent = (await store.syncInfo()).local;
  await runMonthly(key, undefined, "2026-12-01", { type: "save", rule });
  await store.acceptSnapshot(sent, { state: sent, revision: 1, updatedAt: new Date().toISOString() });
  expect((await store.syncInfo()).local.monthlyRules).toEqual([rule]);
  expect(await store.load()).not.toHaveProperty("monthlyRules");
  expect(() => checkedRules([rule, rule])).toThrow();
  expect(() => checkedRules([{ ...rule, day: 0 }])).toThrow();
});
