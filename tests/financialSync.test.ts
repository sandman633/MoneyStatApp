import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { balance, initialState, type State } from "../src/model";
import { mergeStates } from "../server/src/syncModel";
import { db, load, profileStore, runMonthly, selectProfile } from "../src/store";
import { synchronize } from "../src/financialSync";

beforeEach(async () => { await db.data.clear(); await db.meta.clear(); selectProfile("sync-test"); });
const entry = (state: State, id: string, amount: number) => ({ id, kind: "expense" as const, accountId: state.accounts[0].id, categoryId: state.categories[0].id, amount, date: "2026-11-07", note: "" });

it("объединяет независимые офлайн-записи и не дублирует повторный снимок", () => {
  const base = initialState(), local = structuredClone(base), remote = structuredClone(base);
  local.entries.push(entry(local, "local", 100)); remote.entries.push(entry(remote, "remote", 200));
  const merged = mergeStates(base, local, remote);
  expect(merged.entries.map((row) => row.id).sort()).toEqual(["local", "remote"]);
  expect(mergeStates(base, merged, merged)).toEqual(merged);
});
it("при правке и удалении одной записи побеждает отправляемое позже изменение", () => {
  const base = initialState(); base.entries.push(entry(base, "expense", 100));
  const local = structuredClone(base), remote = structuredClone(base);
  local.entries[0].amount = 200; remote.entries = [];
  expect(mergeStates(base, local, remote).entries[0].amount).toBe(200);
  expect(mergeStates(base, remote, local).entries).toHaveLength(0);
  expect(local.entries[0].amount).toBe(200);
  const original = initialState(), left = structuredClone(original), right = structuredClone(original);
  left.entries.push(entry(left, "new", 100)); right.categories = right.categories.filter((item) => item.id !== original.categories[0].id);
  expect(() => mergeStates(original, left, right)).toThrow("связей");
});
it("сохраняет изменения во время запроса, базовую версию и резервную копию атомарно", async () => {
  const state = await load(), store = profileStore();
  expect((await store.syncInfo()).meta.consent).toBe(true);
  const remote = structuredClone(state); remote.entries.push(entry(remote, "server", 100));
  await store.change((next) => { next.entries.push(entry(next, "during-request", 200)); });
  await store.acceptSnapshot(state, { revision: 1, state: remote, updatedAt: new Date().toISOString() });
  const info = await store.syncInfo();
  expect(info.local.entries).toHaveLength(2);
  expect(info.meta.base?.entries).toHaveLength(1);
  expect(info.meta.revision).toBe(1);
  expect(await db.meta.get(`backups:${store.key}`)).toBeTruthy();
});
it("старая локальная база требует нового согласия", async () => {
  await db.data.put({ key: "profile:sync-test", value: initialState() });
  const store = profileStore();
  expect((await store.syncInfo()).meta.consent).toBe(false);
  await store.consent();
  expect((await store.syncInfo()).meta.consent).toBe(true);
});

it("метаданные авторства сохраняют чужого автора и новые офлайн-записи участника", async () => {
  const base = await load(), store = profileStore("member");
  const server = structuredClone(base); server.entries.push(entry(server, "foreign", 100));
  await store.acceptSnapshot(base, { revision: 1, state: server, updatedAt: new Date().toISOString(), entryAuthors: { foreign: "owner" } });
  await store.change((state) => { state.entries.push(entry(state, "pending", 200)); });
  expect((await store.access()).authors).toMatchObject({ foreign: "owner", pending: "member" });
  await store.acceptSnapshot(server, { revision: 2, state: server, updatedAt: new Date().toISOString(), entryAuthors: { foreign: "owner" } });
  expect((await store.load()).entries).toHaveLength(2);
  expect((await store.access()).authors.pending).toBe("member");
});

it("автоматически повторяет гонку версий, последняя отправленная правка побеждает", async () => {
  const base = await load(), store = profileStore();
  await store.acceptSnapshot(base, { revision: 1, state: base, updatedAt: new Date().toISOString() });
  await store.change((state) => { state.accounts[0].name = "Поздняя локальная правка"; });
  const remote = structuredClone(base); remote.accounts[0].name = "Ранняя серверная правка";
  let writes = 0;
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    if (options.method === "GET") return new Response(JSON.stringify({ snapshot: { revision: writes ? 3 : 2, state: remote, updatedAt: new Date().toISOString() } }), { status: 200 });
    const incoming = JSON.parse(String(options.body)); writes++;
    expect(incoming.state.accounts[0].name).toBe("Поздняя локальная правка");
    return new Response(JSON.stringify({ snapshot: { revision: writes === 1 ? 3 : 4, state: writes === 1 ? remote : incoming.state, updatedAt: new Date().toISOString() } }), { status: writes === 1 ? 409 : 200 });
  });
  try {
    await synchronize({ server: "http://127.0.0.1:8080", token: "t".repeat(43), user: { id: "test", email: "test@example.com", displayName: "Тест", emailVerified: true }, expiresAt: Date.now() + 100000 }, store);
    expect(writes).toBe(2);
    expect((await store.syncInfo()).meta.revision).toBe(4);
    expect((await store.load()).accounts[0].name).toBe("Поздняя локальная правка");
  } finally { vi.unstubAllGlobals(); }
});


it("расход до поступления допускает минус, итог не зависит от порядка доставки и повторов", () => {
  const base = initialState(), debit = structuredClone(base), credit = structuredClone(base);
  const expense = entry(base, "expense-a", 11000);
  debit.entries.push(expense);
  credit.entries.push({ ...expense, id: "income-b", kind: "income", amount: 30000,
    categoryId: base.categories.find(category => category.kind === "income")!.id });
  expect(balance(debit, debit.accounts[0])).toBe(-11000);
  for (const [first, second] of [[debit, credit], [credit, debit]]) {
    const merged = mergeStates(base, first, second);
    const replay = mergeStates(base, first, merged);
    expect(replay.entries.map(row => row.id).sort()).toEqual(["expense-a", "income-b"]);
    expect(balance(replay, replay.accounts[0])).toBe(19000);
  }
});

it("платежи с расширенной периодичностью не отправляются на старый сервер", async () => {
  const base = await load(), store = profileStore();
  const rule = { id: "annual", kind: "income" as const, accountId: base.accounts[0].id, currency: base.accounts[0].currency,
    amount: 100, day: 15, categoryId: base.categories.find(c => c.kind === "income")!.id, note: "",
    nextMonth: "2027-01", intervalMonths: 12 as const, paused: false };
  await runMonthly(store.key, undefined, "2026-12-01", { type: "save", rule });
  let calls = 0;
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    calls++;
    expect(options.method).toBe("GET");
    expect(new Headers(options.headers).get("X-MoneyStat-Schedule-Intervals")).toBe("1");
    return new Response(JSON.stringify({ snapshot: null }), { status: 200 });
  });
  try {
    await expect(synchronize({ server: "http://127.0.0.1:8080", token: "t".repeat(43),
      user: { id: "test", email: "test@example.com", displayName: "Тест", emailVerified: true }, expiresAt: Date.now() + 100000 }, store)).rejects.toMatchObject({ status: 426 });
    expect(calls).toBe(1);
    expect((await store.syncInfo()).local.monthlyRules).toEqual([rule]);
  } finally { vi.unstubAllGlobals(); }
});
