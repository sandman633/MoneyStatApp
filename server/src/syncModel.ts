import { withRules, type MonthlyRule, type SyncState as State } from "./monthlyRules.js";
import { validate } from "./financialModel.js";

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
  const byId = (state: State) => new Map((state.monthlyRules ?? []).map(r => [r.id, r]));
  const original = byId(base), pending = byId(local), accepted = byId(remote);
  const rules: MonthlyRule[] = [];
  const stale = new Set<string>();
  const settings = ({ postedThrough, nextMonth, ...rest }: MonthlyRule) => rest;
  const edited = (old: MonthlyRule, rule: MonthlyRule) =>
    !same(settings(old), settings(rule)) || (old.postedThrough === rule.postedThrough && old.nextMonth !== rule.nextMonth);
  for (const id of new Set([...accepted.keys(), ...pending.keys()])) {
    const old = original.get(id), left = pending.get(id), right = accepted.get(id);
    // A background cursor advance cannot undo a deletion or a settings change.
    if (old && (!left || !right)) continue;
    if (!left || !right) { rules.push((left ?? right)!); continue; }
    if (same(old, left)) { rules.push(right); continue; }
    if (same(old, right)) { rules.push(left); continue; }
    // A client ran yesterday's settings offline. Re-evaluate the authoritative
    // rule after commit rather than publishing a payment from a paused schedule.
    if (old && edited(old, right) && !edited(old, left)) {
      stale.add(id);
      rules.push(right);
      continue;
    }
    const selected = old && edited(old, left) ? left : right;
    const through = [left.postedThrough, right.postedThrough].sort().filter(Boolean).pop();
    const nextMonth = through && selected.nextMonth <= through
      ? (left.postedThrough === through ? left.nextMonth : right.nextMonth) : selected.nextMonth;
    rules.push({ ...selected, nextMonth, ...(through ? { postedThrough: through } : {}) });
  }
  const known = new Set(base.entries.map(e => e.id));
  const remoteIds = new Set(remote.entries.map(e => e.id));
  const entries = local.entries.filter(e => {
    if (known.has(e.id)) return true;
    const marker = /^monthly:([\w-]+):(\d{4}-\d{2})$/.exec(e.id);
    if (!marker) return true;
    const id = marker[1]!, month = marker[2]!, right = accepted.get(id);
    // A late offline run must not overwrite an already edited posting or revive
    // a deleted one. Removing the local candidate lets collection take the remote.
    if (stale.has(id) || remoteIds.has(e.id) || (right?.postedThrough && right.postedThrough >= month)) return false;
    return !original.has(id) || !!right;
  });
  const merged: State = { version: 1,
    accounts: collection(base.accounts, local.accounts, remote.accounts),
    categories: collection(base.categories, local.categories, remote.categories),
    entries: collection(base.entries, entries, remote.entries), rates };
  try { validate(merged); } catch { throw new SyncIntegrityError(); }
  return withRules(merged, rules);
}
