import { checkedRules, withRules, type SyncState } from "../server/src/monthlyRules";
import { postMonthly, updateSchedule, type MonthlyRule, type ScheduleAction } from "./recurring";
import Dexie, { type Table } from "dexie";
import { initialState, validate, type State } from "./model";
import { mergeStates, same, type Snapshot } from "../server/src/syncModel";

export interface SyncMeta { consent: boolean; revision: number; base: SyncState | null; pristine: State | null; lastSync?: string; entryAuthors?: Record<string, string>; accountOwners?: Record<string, string> }
export const profileChangedEvent = "moneystat-profile-changed";
export const profileMutationEvent = "moneystat-profile-mutated";
function notify(key: string, mutation = false) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(profileChangedEvent, { detail: key }));
  if (mutation) window.dispatchEvent(new CustomEvent(profileMutationEvent, { detail: key }));
}
class Database extends Dexie {
  data!: Table<{ key: string; value: State }, string>;
  meta!: Table<{ key: string; value: string }, string>;
  constructor() {
    super("MoneyStat");
    this.version(1).stores({ data: "key" });
    this.version(2).stores({ data: "key", meta: "key" });
  }
}
export const db = new Database();
let stateKey = "state";
export function selectProfile(profile: string): void {
  stateKey = `profile:${profile}`;
}

export async function legacyPreview(): Promise<{ accounts: number; entries: number } | null> {
  const key = stateKey;
  return db.transaction("r", db.data, db.meta, async () => {
    if (await db.meta.get("legacy-owner") || await db.meta.get(`legacy-choice:${key}`) || await db.data.get(key)) return null;
    const legacy = await db.data.get("state");
    if (!legacy) return null;
    validate(legacy.value);
    return { accounts: legacy.value.accounts.length, entries: legacy.value.entries.length };
  });
}

export async function resolveLegacy(importData: boolean): Promise<void> {
  const key = stateKey;
  await db.transaction("rw", db.data, db.meta, async () => {
    if (importData) {
      if (await db.meta.get("legacy-owner") || await db.data.get(key)) throw Error("Эти данные уже привязаны или профиль не пуст.");
      const legacy = await db.data.get("state");
      if (!legacy) throw Error("Прежняя база не найдена.");
      validate(legacy.value);
      await db.data.put({ key, value: legacy.value });
      await db.meta.put({ key: "legacy-owner", value: key });
      await db.meta.put({ key: `sync:${key}`, value: JSON.stringify({ consent: true, revision: 0, base: null, pristine: null }) });
    }
    // The original State v1 remains in place as a device-local safety copy.
    await db.meta.put({ key: `legacy-choice:${key}`, value: importData ? "imported" : "skipped" });
  });
}
export function profileStore(actorId?: string, key = stateKey) {
  return {
    load: () => load(key),
    change: (update: (state: State) => void) => change(update, key, actorId),
    restore: (value: unknown) => restore(value, key),
    key,
    syncInfo: () => syncInfo(key),
    access: async () => {
      const stored = await db.meta.get(`sync:${key}`);
      const meta = stored ? JSON.parse(stored.value) as SyncMeta : null;
      return { revision: meta?.revision ?? 0, authors: meta?.entryAuthors ?? {}, owners: meta?.accountOwners ?? {} };
    },
    consent: () => consentSync(key),
    acceptSnapshot: (sent: SyncState, snapshot: Snapshot, replace = false) => acceptSnapshot(key, sent, snapshot, replace),
    backup: async (state: State) => {
      validate(state);
      await db.transaction("rw", db.meta, async () => {
        const backups = JSON.parse((await db.meta.get(`backups:${key}`))?.value ?? "[]") as { at: string; state: State }[];
        backups.push({ at: new Date().toISOString(), state });
        await db.meta.put({ key: `backups:${key}`, value: JSON.stringify(backups.slice(-5)) });
      });
    },
    backups: async () => JSON.parse((await db.meta.get(`backups:${key}`))?.value ?? "[]") as { at: string; state: State }[],
  };
}
export function storeForProfile(profile: string, actorId?: string) { return profileStore(actorId, `profile:${profile}`); }
export async function load(key = stateKey): Promise<State> {
  return db.transaction("rw", db.data, db.meta, async () => {
    let row = await db.data.get(key);
    if (!row) {
      row = { key, value: initialState() };
      await db.data.put(row);
      if (!await db.meta.get(`sync:${key}`)) await db.meta.put({ key: `sync:${key}`, value: JSON.stringify({ consent: true, revision: 0, base: null, pristine: row.value }) });
    }
    validate(row.value);
    return row.value;
  });
}
export async function change(update: (s: State) => void, key = stateKey, actorId?: string): Promise<State> {
  const result = await db.transaction("rw", db.data, db.meta, async () => {
    const row = await db.data.get(key);
    if (!row) throw Error("База ещё не готова.");
    const existingEntries = new Set(row.value.entries.map((entry) => entry.id));
    update(row.value);
    validate(row.value);
    await db.data.put(row);
    if (actorId) {
      const stored = await db.meta.get(`sync:${key}`);
      if (stored) {
        const meta = JSON.parse(stored.value) as SyncMeta;
        meta.entryAuthors ??= {};
        for (const entry of row.value.entries) if (!existingEntries.has(entry.id)) meta.entryAuthors[entry.id] ??= actorId;
        await db.meta.put({ key: `sync:${key}`, value: JSON.stringify(meta) });
      }
    }
    return row.value;
  });
  notify(key, true); return result;
}
export async function restore(value: unknown, key = stateKey): Promise<State> {
  validate(value as State);
  const state = value as State;
  await db.data.put({ key, value: state });
  notify(key, true);
  return state;
}

// Join only within the snapshot transaction. Exports and the standalone ledger
// remain plain State v1. A previously local schedule needs no data migration.
export async function syncState(key: string, state: State): Promise<SyncState> {
  const saved = await db.meta.get("monthly:" + key);
  return withRules(state, checkedRules(JSON.parse(saved?.value ?? "[]")));
}

async function syncInfo(key: string): Promise<{ local: SyncState; meta: SyncMeta }> {
  await load(key);
  return db.transaction("r", db.data, db.meta, async () => {
    const row = (await db.data.get(key))!;
    validate(row.value);
    const stored = await db.meta.get(`sync:${key}`);
    const meta: SyncMeta = stored ? JSON.parse(stored.value) : { consent: false, revision: 0, base: null, pristine: null };
    if (meta.base) validate(meta.base);
    return { local: await syncState(key, row.value), meta };
  });
}
async function consentSync(key: string) {
  await db.transaction("rw", db.meta, async () => {
    const stored = await db.meta.get(`sync:${key}`);
    const meta: SyncMeta = stored ? JSON.parse(stored.value) : { consent: false, revision: 0, base: null, pristine: null };
    await db.meta.put({ key: `sync:${key}`, value: JSON.stringify({ ...meta, consent: true }) });
  });
}
async function acceptSnapshot(key: string, sent: SyncState, snapshot: Snapshot, replace: boolean) {
  validate(snapshot.state);
  await db.transaction("rw", db.data, db.meta, async () => {
    const current = await syncState(key, (await db.data.get(key))!.value);
    const stored = await db.meta.get(`sync:${key}`);
    const previous: SyncMeta | null = stored ? JSON.parse(stored.value) : null;
    // A different tab may already have accepted a newer server revision.
    if (previous && previous.revision > snapshot.revision) return;
    if (replace && !same(current, sent)) throw Error("Локальные данные изменились во время выбора. Повторите синхронизацию.");
    const state = replace ? snapshot.state : mergeStates(sent, current, snapshot.state);
    validate(state);
    const ledger = withRules(state), original = withRules(current);
    const backups = JSON.parse((await db.meta.get(`backups:${key}`))?.value ?? "[]") as { at: string; state: State }[];
    if (!backups.length || !same(backups[backups.length - 1]!.state, original)) backups.push({ at: new Date().toISOString(), state: original });
    if (!same(original, ledger)) backups.push({ at: new Date().toISOString(), state: ledger });
    await db.meta.put({ key: `backups:${key}`, value: JSON.stringify(backups.slice(-5)) });
    await db.data.put({ key, value: ledger });
    if (!same(current.monthlyRules, state.monthlyRules))
      await db.meta.put({ key: "monthly:" + key, value: JSON.stringify(state.monthlyRules ?? []) });
    await db.meta.put({ key: `sync:${key}`, value: JSON.stringify({ consent: true, revision: snapshot.revision, base: snapshot.state, pristine: null, lastSync: new Date().toISOString(), entryAuthors: { ...previous?.entryAuthors, ...snapshot.entryAuthors }, accountOwners: snapshot.accountOwners ?? {} }) });
  });
  notify(key);
}

// Keep rule changes, cursor advancement, postings and authorship atomic.
export async function runMonthly(key: string, actor: string | undefined, date: string, action?: ScheduleAction) {
  const result = await db.transaction("rw", db.data, db.meta, async () => {
    const scheduleKey = "monthly:" + key;
    const saved = await db.meta.get(scheduleKey);
    const rules: MonthlyRule[] = JSON.parse(saved?.value ?? "[]");
    if (!action && !rules.some(r => !r.paused && r.nextMonth <= date.slice(0, 7)))
      return { rules, count: 0, blocked: [] as string[], changed: false };
    const row = await db.data.get(key);
    if (!row) throw Error("Сначала откройте базу.");
    if (action) updateSchedule(rules, row.value, date, action);
    const { added, blocked } = postMonthly(row.value, rules, date);
    if (added.length) {
      await db.data.put(row);
      if (actor) {
        const metaRow = await db.meta.get("sync:" + key);
        if (!metaRow) throw Error("Нет данных профиля для записи авторства.");
        const meta: SyncMeta = JSON.parse(metaRow.value);
        meta.entryAuthors ??= {};
        for (const entry of added) meta.entryAuthors[entry.id] = actor;
        await db.meta.put({ key: metaRow.key, value: JSON.stringify(meta) });
      }
    }
    const value = JSON.stringify(rules);
    const changed = saved?.value !== value;
    if (changed) await db.meta.put({ key: scheduleKey, value });
    return { rules, count: added.length, blocked, changed };
  });
  if (result.count || result.changed) notify(key, true);
  return result;
}
