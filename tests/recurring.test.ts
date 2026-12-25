import { checkedRules, withRules } from "../server/src/monthlyRules";
import { mergeStates } from "../server/src/syncModel";
import "fake-indexeddb/auto";
import { beforeEach, expect, it } from "vitest";
import { initialState, totals, validate, balance } from "../src/model";
import { dueDate, firstMonth, nextMonth, paymentKind, postMonthly, updateSchedule, type MonthlyRule } from "../src/recurring";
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

it("тип операции определяется выбранными счетами, а не отдельным переключателем", () => {
  expect(paymentKind("", "")).toBe("");
  expect(paymentKind("card", "")).toBe("expense");
  expect(paymentKind("", "jar")).toBe("income");
  expect(paymentKind("card", "jar")).toBe("transfer");
});

it("полугодовой доход и годовой расход догоняют только плановые даты, в том числе високосные", async () => {
  const state = await store.load();
  const income: MonthlyRule = { id: "income-half-year", kind: "income", accountId: "jar", currency: "RUB",
    categoryId: state.categories.find(c => c.kind === "income")!.id, note: "Проценты", amount: 2000, day: 31,
    nextMonth: "2027-02", intervalMonths: 6, paused: false };
  const expense: MonthlyRule = { ...income, id: "expense-year", kind: "expense", accountId: "card",
    categoryId: state.categories.find(c => c.kind === "expense")!.id, intervalMonths: 12, amount: 1000 };
  const checked = checkedRules([income, expense]);
  expect(checked).toEqual([income, expense]);
  for (const intervalMonths of [0, 2, 4, 13, "6", null]) expect(() => checkedRules([{ ...income, intervalMonths }])).toThrow();
  expect(nextMonth("2027-08", 6)).toBe("2028-02");
  await runMonthly(key, undefined, "2027-01-15", { type: "save", rule: income });
  await runMonthly(key, undefined, "2027-01-15", { type: "save", rule: expense });
  expect((await runMonthly(key, undefined, "2027-02-27")).count).toBe(0);
  expect((await runMonthly(key, undefined, "2028-03-01")).count).toBe(5);
  const updated = await store.load();
  expect(updated.entries.filter(e => e.kind === "income").map(e => e.date)).toEqual(["2027-02-28", "2027-08-31", "2028-02-29"]);
  expect(updated.entries.filter(e => e.kind === "expense").map(e => e.date)).toEqual(["2027-02-28", "2028-02-29"]);
  expect(totals(updated, updated.entries)).toEqual({ income: 6000, expense: 2000 });
  expect(balance(updated, updated.accounts[0])).toBe(1000000 - 2000);
  expect(balance(updated, updated.accounts[1])).toBe(6000);
  const after = await runMonthly(key, undefined, "2028-03-02");
  expect(after.count).toBe(0);
  expect(after.rules.map(r => [r.intervalMonths, r.nextMonth])).toEqual([[6, "2028-08"], [12, "2029-02"]]);
});

it("пауза и возобновление сохраняют фазу полугодовых и годовых платежей", async () => {
  const state = await store.load();
  for (const intervalMonths of [6, 12] as const) {
    const rules: MonthlyRule[] = [{ ...rule, day: 31, nextMonth: "2027-02", paused: true, intervalMonths }];
    expect(postMonthly(state, rules, "2028-03-01").added).toHaveLength(0);
    updateSchedule(rules, state, "2028-03-01", { type: "resume", previous: structuredClone(rules[0]) });
    expect(rules[0].nextMonth).toBe(intervalMonths === 6 ? "2028-08" : "2029-02");
    expect(postMonthly(state, rules, "2028-03-01").added).toHaveLength(0);
  }
  const rules: MonthlyRule[] = [{ ...rule, day: 31, nextMonth: "2027-02", paused: true, intervalMonths: 12 }];
  updateSchedule(rules, state, "2028-02-29", { type: "resume", previous: structuredClone(rules[0]) });
  expect(rules[0].nextMonth).toBe("2028-02");
  expect(postMonthly(state, rules, "2028-02-29").added).toHaveLength(1);
});

it("два офлайн-устройства не дублируют полугодовой перевод и не сбивают расписание", async () => {
  const base = withRules(await store.load(), [{ ...rule, intervalMonths: 6 }]);
  const phone = structuredClone(base), desktop = structuredClone(base);
  postMonthly(phone, phone.monthlyRules!, "2027-12-06");
  postMonthly(desktop, desktop.monthlyRules!, "2027-06-06");
  for (const [left, right] of [[phone, desktop], [desktop, phone]]) {
    const merged = mergeStates(base, left, right);
    expect(merged.entries.map(e => e.date).sort()).toEqual(["2026-12-06", "2027-06-06", "2027-12-06"]);
    expect(merged.monthlyRules![0]).toMatchObject({ intervalMonths: 6, nextMonth: "2028-06", postedThrough: "2027-12" });
    expect(postMonthly(merged, merged.monthlyRules!, "2028-05-30").added).toHaveLength(0);
  }
});

it("новая периодичность побеждает устаревший расчёт и сохраняет фазу после уже принятых записей", async () => {
  const base = withRules(await store.load(), [rule]);
  const changed = withRules(base, [{ ...rule, intervalMonths: 6, nextMonth: "2027-01" }]);
  const stale = structuredClone(base);
  postMonthly(stale, stale.monthlyRules!, "2027-03-07");
  // Existing accepted operations remain; selected new cadence advances from January to July.
  const merged = mergeStates(base, changed, stale);
  expect(merged.entries).toHaveLength(4);
  expect(merged.monthlyRules![0]).toMatchObject({ intervalMonths: 6, nextMonth: "2027-07", postedThrough: "2027-03" });
  // Unaccepted offline results from the superseded rule do not appear in the ledger.
  expect(mergeStates(base, stale, changed)).toEqual(changed);
});
