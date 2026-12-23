import { validate, type Entry, type State } from "./model";

export type MonthlyRule = Pick<Entry, "kind" | "accountId" | "toId" | "categoryId" | "amount" | "received" | "note"> & {
  id: string;
  currency: string;
  targetCurrency?: string;
  day: number;
  nextMonth: string;
  postedThrough?: string;
  paused: boolean;
};

export function nextMonth(month: string) {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? (year + 1) + "-01" : year + "-" + String(number + 1).padStart(2, "0");
}

export function dueDate(month: string, day: number) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) || !Number.isInteger(day) || day < 1 || day > 31)
    throw Error("Выберите месяц и день от 1 до 31.");
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return month + "-" + String(Math.min(day, last)).padStart(2, "0");
}

export function firstMonth(date: string, day: number) {
  const month = date.slice(0, 7);
  return dueDate(month, day) < date ? nextMonth(month) : month;
}

function validMoney(value?: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 1e12;
}

export function problem(rule: MonthlyRule, state: State) {
  const source = state.accounts.find(a => a.id === rule.accountId);
  if (!source || source.currency !== rule.currency) return "Проверьте исходный счёт и валюту.";
  if (!validMoney(rule.amount)) return "Введите положительную сумму.";
  if (rule.kind === "transfer") {
    const target = state.accounts.find(a => a.id === rule.toId);
    if (!target || target.id === source.id || target.currency !== rule.targetCurrency)
      return "Выберите другой счёт зачисления и проверьте валюту.";
    if (!validMoney(rule.received) || (source.currency === target.currency && rule.amount !== rule.received))
      return "Проверьте сумму зачисления.";
  } else if (!state.categories.some(c => c.id === rule.categoryId && c.kind === rule.kind)) {
    return "Проверьте категорию операции.";
  }
  return "";
}

export type ScheduleAction =
  | { type: "save"; rule: MonthlyRule; previous?: MonthlyRule }
  | { type: "pause" | "resume" | "remove"; previous: MonthlyRule };

export function updateSchedule(rules: MonthlyRule[], state: State, date: string, action: ScheduleAction) {
  const previous = action.previous;
  const existing = previous && rules.find(r => r.id === previous.id);
  if (previous && (!existing || JSON.stringify(previous) !== JSON.stringify(existing)))
    throw Error("Правило изменилось. Откройте его заново.");
  if (action.type === "save") {
    const rule = action.rule;
    dueDate(rule.nextMonth, rule.day);
    if (rule.nextMonth < date.slice(0, 7) || (previous?.postedThrough && rule.nextMonth <= previous.postedThrough))
      throw Error("Выберите текущий или следующий доступный месяц.");
    if (previous && rule.id !== previous.id) throw Error("Правило изменилось.");
    const error = problem(rule, state);
    if (error) throw Error(error);
    if (!previous && rules.some(r => r.id === rule.id)) throw Error("Правило уже сохранено.");
    if (existing) rules[rules.indexOf(existing)] = { ...rule, postedThrough: existing.postedThrough };
    else rules.push({ ...rule });
  } else if (existing) {
    if (action.type === "remove") rules.splice(rules.indexOf(existing), 1);
    else {
      existing.paused = action.type === "pause";
      if (!existing.paused) {
        const first = firstMonth(date, existing.day);
        if (existing.nextMonth < first) existing.nextMonth = first;
      }
    }
  }
}

// The entry and the advanced month are committed together by the profile store.
// An edited or deleted posting must never be recreated on a later launch.
export function postMonthly(state: State, rules: MonthlyRule[], date: string) {
  const added: Entry[] = [];
  const blocked: string[] = [];
  const ids = new Set(state.entries.map(e => e.id));
  const markers = new Set(state.entries.map(e => e.externalId));
  for (const rule of rules) {
    if (rule.paused || dueDate(rule.nextMonth, rule.day) > date) continue;
    const issue = problem(rule, state);
    if (issue) { blocked.push(issue); continue; }
    const start = rule.nextMonth;
    const through = rule.postedThrough;
    const checkpoint = state.entries.length;
    const batch = added.length;
    while (dueDate(rule.nextMonth, rule.day) <= date) {
      const month = rule.nextMonth;
      const marker = "monthly:" + rule.id + ":" + month;
      if (!ids.has(marker) && !markers.has(marker)) {
        const entry: Entry = {
          id: marker, externalId: marker, date: dueDate(month, rule.day),
          kind: rule.kind, amount: rule.amount, accountId: rule.accountId, note: rule.note,
          ...(rule.kind === "transfer" ? { toId: rule.toId, received: rule.received } : { categoryId: rule.categoryId }),
        };
        state.entries.push(entry);
        added.push(entry);
        ids.add(marker);
      }
      rule.postedThrough = month;
      rule.nextMonth = nextMonth(month);
    }
    if (added.length > batch) {
      try { validate(state); }
      catch {
        // A balance limit in one rule must not prevent the others from running.
        state.entries.length = checkpoint;
        added.length = batch;
        rule.nextMonth = start;
        rule.postedThrough = through;
        blocked.push("Проверьте сумму и лимит баланса для " + (rule.note || rule.currency) + ".");
      }
    }
  }
  return { added, blocked };
}
