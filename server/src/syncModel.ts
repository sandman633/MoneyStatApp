import { validate, type State } from "./financialModel.js";

export interface Snapshot { revision: number; state: State; updatedAt: string; entryAuthors?: Record<string, string>; accountOwners?: Record<string, string> }
export function canonical(value: unknown): string {
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value);
}
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export class SyncIntegrityError extends Error {
  constructor() { super("Изменения пока не могут быть объединены без нарушения связей или денежных правил. Все локальные записи сохранены; синхронизация повторится автоматически."); }
}

/** Incoming local edits win over changes already accepted by the server. No device clock comparison. */
export function mergeStates(base: State, local: State, remote: State): State {
  function choose<T>(before: T | undefined, left: T | undefined, right: T | undefined): T | undefined {
    return same(left, before) ? right : left;
  }
  function collection<T extends { id: string }>(before: T[], left: T[], right: T[]): T[] {
    const b = new Map(before.map((item) => [item.id, item]));
    const l = new Map(left.map((item) => [item.id, item]));
    const r = new Map(right.map((item) => [item.id, item]));
    return [...new Set([...r.keys(), ...l.keys(), ...b.keys()])].flatMap((id) => {
      const item = choose(b.get(id), l.get(id), r.get(id));
      return item ? [item] : [];
    });
  }
  const rates: Record<string, number> = {};
  for (const code of new Set([...Object.keys(base.rates), ...Object.keys(local.rates), ...Object.keys(remote.rates)])) {
    const value = choose(base.rates[code], local.rates[code], remote.rates[code]);
    if (value !== undefined) rates[code] = value;
  }
  const merged: State = { version: 1,
    accounts: collection(base.accounts, local.accounts, remote.accounts),
    categories: collection(base.categories, local.categories, remote.categories),
    entries: collection(base.entries, local.entries, remote.entries), rates };
  try { validate(merged); } catch { throw new SyncIntegrityError(); }
  return merged;
}
