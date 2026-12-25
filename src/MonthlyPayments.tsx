import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { id, money, today, type State } from "./model";
import { dueDate, nextMonth, paymentKind, problem, type MonthlyRule, type ScheduleAction, type IntervalMonths } from "./recurring";
import { profileChangedEvent, runMonthly } from "./store";
import { ruleInterval } from "../server/src/monthlyRules";
import "./monthly.css";

const intervalLabels: Record<IntervalMonths, string> = { 1: "Раз в месяц", 6: "Раз в полгода", 12: "Раз в год" };
const kinds = { transfer: "Перевод", expense: "Расход", income: "Доход" };
const displayDate = (date: string) => date.split("-").reverse().join(".");
const amountText = (value: number, currency: string) =>
  (value / 100).toLocaleString("ru-RU", { style: "currency", currency });

type Props = {
  state: State;
  profile: string;
  actor?: string;
  visible: boolean;
  onNotice: (text: string) => void;
};

export default function MonthlyPayments({ state, profile, actor, visible, onNotice }: Props) {
  const [rules, setRules] = useState<MonthlyRule[]>([]);
  const [editing, setEditing] = useState<MonthlyRule | "new">();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(false);
  const saving = useRef(false);
  const run = async (action?: ScheduleAction) => {
    if (action && saving.current) return;
    if (action) { saving.current = true; setBusy(true); }
    try {
      const result = await runMonthly(profile, actor, today(), action);
      if (!alive.current) return;
      setRules(result.rules);
      if (action) setEditing(undefined);
      setError("");
      if (result.count) onNotice("Автоплатежи · добавлено операций: " + result.count);
      if (result.blocked.length) setError("Есть пропущенные автоплатежи. Откройте «Счета». " + result.blocked[0]);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Не удалось проверить автоплатежи.");
    } finally {
      if (action) saving.current = false;
      if (action && alive.current) setBusy(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    let timer: number;
    const check = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      void run();
      const midnight = new Date();
      midnight.setHours(24, 0, 1, 0);
      timer = window.setTimeout(check, midnight.getTime() - Date.now());
    };
    check();
    const updated = (event: Event) => {
      if ((event as CustomEvent).detail === profile && !saving.current) check();
    };
    window.addEventListener(profileChangedEvent, updated);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      alive.current = false;
      clearTimeout(timer);
      window.removeEventListener(profileChangedEvent, updated);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [profile, actor]);

  if (!visible) return error ? <p className="account-notice sync-warning">{error}</p> : null;
  const name = (id?: string) => state.accounts.find(a => a.id === id)?.name ?? "Счёт недоступен";
  return <section className="panel recurring" aria-label="Автоплатежи">
    <div className="recurring-head">
      <h2><CalendarClock size={20} />Автоплатежи</h2>
      {!editing && <button disabled={busy} onClick={() => { setEditing("new"); setError(""); }}><Plus size={16}/> Новый автоплатёж</button>}
    </div>
    <p className="help">Периодические записи в MoneyStat. Деньги в банке не перемещаются. {actor ? "Расписание синхронизируется в этом пространстве. Создайте правило один раз на любом устройстве." : "Правила хранятся на этом устройстве."}</p>
    {editing && <Editor key={editing === "new" ? "new" : editing.id} state={state} previous={editing === "new" ? undefined : editing}
      busy={busy} cancel={() => { setEditing(undefined); setError(""); }} save={rule => void run({ type: "save", rule, previous: editing === "new" ? undefined : editing })} />}
    {error && <p className="auth-error" role="alert">{error}</p>}
    {rules.map(rule => {
      const issue = problem(rule, state);
      const detail = rule.kind === "transfer" ? name(rule.toId) : state.categories.find(c => c.id === rule.categoryId)?.name;
      return <div key={rule.id} className="recurring-item">
        <div>
          <strong>{rule.note || kinds[rule.kind]} · {amountText(rule.amount, rule.currency)}</strong>
          <p>{rule.kind !== "transfer" && kinds[rule.kind] + " · "}{name(rule.accountId)} {rule.kind === "transfer" ? "→" : "·"} {detail}
            {rule.targetCurrency && rule.targetCurrency !== rule.currency && " · " + amountText(rule.received!, rule.targetCurrency)}</p>
          <small>{intervalLabels[ruleInterval(rule)]} · {rule.day}-го числа · {rule.paused ? "На паузе" : "Следующая дата " + displayDate(dueDate(rule.nextMonth, rule.day))}</small>
          {issue && <p className="auth-error">{issue}</p>}
        </div>
        <div className="account-actions">
          <button disabled={busy || !!editing} onClick={() => { setEditing(rule); setError(""); }}>Изменить</button>
          <button disabled={busy || !!editing} onClick={() => void run({ type: rule.paused ? "resume" : "pause", previous: rule })}>{rule.paused ? "Продолжить" : "Пауза"}</button>
          <button disabled={busy || !!editing} onClick={() => {
            if (confirm("Удалить автоплатёж? Уже созданные операции сохранятся.")) void run({ type: "remove", previous: rule });
          }}>Удалить</button>
        </div>
      </div>;
    })}
  </section>;
}

function Editor({ state, previous, busy, cancel, save }: {
  state: State; previous?: MonthlyRule; busy: boolean; cancel: () => void; save: (rule: MonthlyRule) => void;
}) {
  const [from, setFrom] = useState(previous?.kind === "income" ? "" : previous?.accountId ?? "");
  const [to, setTo] = useState(previous?.kind === "income" ? previous.accountId : previous?.kind === "transfer" ? previous.toId ?? "" : "");
  const [interval, setInterval] = useState<IntervalMonths>(previous ? ruleInterval(previous) : 1);
  const kind = paymentKind(from, to);
  const [day, setDay] = useState(String(previous?.day ?? ""));
  const [month, setMonth] = useState(previous?.nextMonth ?? "");
  const [error, setError] = useState("");
  const [ruleId] = useState(() => previous?.id ?? id());
  const source = state.accounts.find(a => a.id === from);
  const target = state.accounts.find(a => a.id === to);
  const account = kind === "income" ? target : source;
  const cross = kind === "transfer" && source && target && target.currency !== source.currency;
  const date = today();
  const thisMonth = date.slice(0, 7);
  const minimum = previous?.postedThrough && previous.postedThrough >= thisMonth
    ? nextMonth(previous.postedThrough) : thisMonth;
  const validDay = Number.isInteger(+day) && +day >= 1 && +day <= 31;
  const due = validDay && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ? dueDate(month, +day) : "";
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const form = new FormData(e.currentTarget);
      if (!kind || !account || (kind === "transfer" && !target)) throw Error("Выберите хотя бы один счёт.");
      if (!due || month < minimum) throw Error("Проверьте месяц начала.");
      const amount = money(String(form.get("amount")));
      const rule: MonthlyRule = {
        id: ruleId, kind, amount, accountId: account.id, currency: account.currency,
        ...(interval === 1 ? {} : { intervalMonths: interval }),
        note: String(form.get("note")).trim(), day: +day, nextMonth: month, paused: previous?.paused ?? false,
        ...(kind === "transfer" ? { toId: to, targetCurrency: target!.currency, received: cross ? money(String(form.get("received"))) : amount }
          : { categoryId: String(form.get("category")) }),
      };
      const issue = problem(rule, state);
      if (issue) throw Error(issue);
      setError("");
      save(rule);
    } catch (e) { setError(e instanceof Error ? e.message : "Проверьте данные."); }
  }
  return <form onSubmit={submit}>
    <label>Комментарий<input name="note" maxLength={300} defaultValue={previous?.note} placeholder="Необязательно"/></label>
    <label>Откуда<select value={from} onChange={e => setFrom(e.target.value)}>
      <option value="">Не выбрано</option>
      {from && !source && <option value={from}>Счёт недоступен</option>}
      {state.accounts.filter(a => a.id !== to).map(a => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}
    </select></label>
    <label>Куда<select value={to} onChange={e => setTo(e.target.value)}>
      <option value="">Не выбрано</option>
      {to && !target && <option value={to}>Счёт недоступен</option>}
      {state.accounts.filter(a => a.id !== from).map(a => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}
    </select></label>
    <p className="help" aria-live="polite">{kind ? "Тип операции: " + kinds[kind] : "Выберите один счёт для дохода или расхода, два — для перевода."}</p>
    {(kind === "expense" || kind === "income") && <label>Категория<select name="category" key={kind} required defaultValue={previous?.kind === kind ? previous.categoryId : ""}>
      <option value="">Выберите категорию</option>
      {state.categories.filter(c => c.kind === kind).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>}
    <label>Периодичность<select value={interval} onChange={e => setInterval(Number(e.target.value) as IntervalMonths)}>
      {Object.entries(intervalLabels).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select></label>
    <label>Сумма{account && " · " + account.currency}<input name="amount" required inputMode="decimal" defaultValue={previous ? (previous.amount / 100).toFixed(2) : ""}/></label>
    {cross && <label>Зачислять · {target.currency}<input name="received" required inputMode="decimal" defaultValue={previous?.received ? (previous.received / 100).toFixed(2) : ""}/></label>}
    <label>Число месяца<input type="number" min="1" max="31" required value={day} onChange={e => setDay(e.target.value)}/></label>
    <label>Начать с месяца<input type="month" placeholder="ГГГГ-ММ" min={minimum} max="9998-12" value={month} onChange={e => setMonth(e.target.value)} required/></label>
    <p className="help">{due && (due <= date && !previous?.paused ? "При сохранении будет добавлена операция за " : "Дата по расписанию: ") + displayDate(due) + ". "}
      Если такого числа нет, берём последний день месяца. Пропущенные платежи по расписанию добавятся при открытии приложения.</p>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <div className="account-actions">
      <button className="primary" disabled={busy} type="submit">Сохранить автоплатёж</button>
      <button type="button" disabled={busy} onClick={cancel}>Отмена</button>
    </div>
  </form>;
}
