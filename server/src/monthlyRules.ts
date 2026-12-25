import type { Entry, State } from "./financialModel.js";

export const intervalChoices = [1, 6, 12] as const;
export type IntervalMonths = typeof intervalChoices[number];

export type MonthlyRule = Pick<Entry, "kind" | "accountId" | "toId" | "categoryId" | "amount" | "received" | "note"> & {
  id: string;
  currency: string;
  targetCurrency?: string;
  day: number;
  intervalMonths?: IntervalMonths; // absent in existing monthly rules; defaults to 1
  nextMonth: string;
  postedThrough?: string;
  paused: boolean;
};

export function ruleInterval(rule: MonthlyRule): IntervalMonths {
  return rule.intervalMonths ?? 1;
}

export function hasExtendedIntervals(rules: MonthlyRule[] | undefined): boolean {
  return !!rules?.some(rule => ruleInterval(rule) !== 1);
}

// Calendar arithmetic, independent of month length and local time zone.
function monthIndex(month: string) {
  const [year, number] = month.split("-").map(Number);
  return year! * 12 + number! - 1;
}
export function advanceMonth(month: string, count = 1): string {
  const index = monthIndex(month) + count;
  return String(Math.floor(index / 12)).padStart(4, "0") + "-" + String(index % 12 + 1).padStart(2, "0");
}
// Advance along the original cadence, never re-anchor based on the resume date.
export function advancePastMonth(month: string, through: string, interval: IntervalMonths): string {
  const distance = monthIndex(through) - monthIndex(month);
  return distance < 0 ? month : advanceMonth(month, (Math.floor(distance / interval) + 1) * interval);
}

// Internal JSONB representation only. State v1 exports and HTTP state stay unchanged.
export type SyncState = State & { monthlyRules?: MonthlyRule[] };

export function withRules(state: State, rules: MonthlyRule[] = []): SyncState {
  const { monthlyRules: _, ...data } = state as SyncState;
  return rules.length ? { ...data, monthlyRules: rules } : data;
}

export function checkedRules(value: unknown): MonthlyRule[] {
  const ids = new Set<string>();
  const month = (v: unknown) => typeof v === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(v);
  const ref = (v: unknown) => typeof v === "string" && !!v.trim() && v.length <= 80;
  const currency = (v: unknown) => typeof v === "string" && /^[A-Z]{3}$/.test(v);
  const money = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 1e12;
  const invalid = () => Error("Некорректное расписание автоплатежей.");
  if (!Array.isArray(value)) throw invalid();
  for (const r of value) {
    // Removed accounts and currency changes block execution locally, not unrelated sync.
    if (!r || typeof r.id !== "string" || !/^[\w-]{1,60}$/.test(r.id) || ids.has(r.id) ||
        !ref(r.accountId) || !currency(r.currency) || !money(r.amount) ||
        typeof r.note !== "string" || r.note.length > 300 || typeof r.paused !== "boolean" ||
        !Number.isInteger(r.day) || r.day < 1 || r.day > 31 || !month(r.nextMonth) ||
        (r.intervalMonths !== undefined && !intervalChoices.includes(r.intervalMonths)) ||
        (r.postedThrough !== undefined && (!month(r.postedThrough) || r.postedThrough >= r.nextMonth)) ||
        (r.kind === "transfer" ? !ref(r.toId) || r.accountId === r.toId || !currency(r.targetCurrency) ||
          !money(r.received) || (r.currency === r.targetCurrency && r.amount !== r.received)
          : !["expense", "income"].includes(r.kind) || !ref(r.categoryId))) throw invalid();
    ids.add(r.id);
  }
  return value;
}
