import { useId, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { today } from "./model";
import { calendarMonth, monthRange, orderedRange, type DateRange } from "./analyticsModel";

const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" });
const months = Array.from({ length: 12 }, (_, i) => monthFormat
  .format(new Date(Date.UTC(2026, i, 1))));
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const fullDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const formatDate = (date: string) => date.split("-").reverse().join(".");
const formatMonth = (year: number, month: number) => String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0");

export default function DateRangePicker({ label, value, open, onToggle, onChange, onClose }: {
  label: string;
  value: DateRange;
  open: boolean;
  onToggle: () => void;
  onChange: (range: DateRange) => void;
  onClose: () => void;
}) {
  const id = useId();
  return <div className="analytics-wide range-field">
    <span className="range-label" id={id + "-label"}>{label}</span>
    <button type="button" className="range-trigger" aria-labelledby={id + "-label " + id + "-value"}
      aria-expanded={open} aria-controls={open ? id + "-calendar" : undefined} onClick={onToggle}>
      <CalendarDays size={18} aria-hidden="true" />
      <span id={id + "-value"}>{formatDate(value.start)} — {formatDate(value.end)}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <Calendar id={id + "-calendar"} label={label} initial={value} onChange={onChange} onClose={onClose} />}
  </div>;
}

function Calendar({ id, label, initial, onChange, onClose }: {
  id: string; label: string; initial: DateRange; onChange: (range: DateRange) => void; onClose: () => void;
}) {
  const [month, setMonth] = useState(initial.start.slice(0, 7));
  const [first, setFirst] = useState<string | null>(null);
  const [year, monthNumber] = month.split("-").map(Number);
  const { blanks, dates } = calendarMonth(month);
  const currentDate = today();
  // A sliding year list provides fast jumps without rendering thousands of options.
  const firstYear = Math.max(1, year - 40);
  const lastYear = Math.min(9999, year + 40);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i);
  const prevDisabled = year === 1 && monthNumber === 1;
  const nextDisabled = year === 9999 && monthNumber === 12;
  function shift(delta: number) {
    const next = year * 12 + monthNumber - 1 + delta;
    if (next < 12 || next >= 10000 * 12) return;
    setMonth(formatMonth(Math.floor(next / 12), next % 12 + 1));
  }
  function choose(date: string) {
    if (first === null) setFirst(date);
    else onChange(orderedRange(first, date));
  }
  return <section className="range-calendar" id={id} role="group" aria-label={"Календарь: " + label}
    onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
    <div className="range-calendar-nav">
      <button type="button" className="range-arrow" aria-label="Предыдущий месяц календаря" disabled={prevDisabled} onClick={() => shift(-1)}><ChevronLeft size={20} /></button>
      <select aria-label="Месяц календаря" value={monthNumber} onChange={e => setMonth(formatMonth(year, Number(e.target.value)))}>
        {months.map((name, i) => <option key={i} value={i + 1}>{name}</option>)}
      </select>
      <select aria-label="Год календаря" value={year} onChange={e => setMonth(formatMonth(Number(e.target.value), monthNumber))}>
        {years.map(value => <option key={value} value={value}>{String(value).padStart(4, "0")}</option>)}
      </select>
      <button type="button" className="range-arrow" aria-label="Следующий месяц календаря" disabled={nextDisabled} onClick={() => shift(1)}><ChevronRight size={20} /></button>
    </div>
    <p className="range-hint" aria-live="polite">{first ? "Первая дата: " + formatDate(first) + ". Выберите вторую." : "Выберите первую дату, затем вторую."}</p>
    <div className="range-days">
      {weekdays.map(day => <span className="range-weekday" key={day} aria-hidden="true">{day}</span>)}
      {Array.from({ length: blanks }, (_, i) => <span key={"blank-" + i} aria-hidden="true" />)}
      {dates.map(date => {
        const selected = first ? date === first : date >= initial.start && date <= initial.end;
        const endpoint = first ? date === first : date === initial.start || date === initial.end;
        return <button type="button" key={date} data-date={date} aria-label={fullDate.format(new Date(date + "T12:00:00Z"))}
          aria-pressed={selected} aria-current={date === currentDate ? "date" : undefined}
          className={"range-day" + (selected ? " range-selected" : "") + (endpoint ? " range-endpoint" : "")}
          onClick={() => choose(date)}>{Number(date.slice(-2))}</button>;
      })}
    </div>
    <div className="range-actions">
      <button type="button" onClick={() => onChange(monthRange(month))}>Весь месяц</button>
      <button type="button" onClick={onClose}>Отмена</button>
    </div>
  </section>;
}
