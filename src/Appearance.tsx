import { useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import "./appearance.css";

const modes = [["system", "Система", Monitor], ["light", "Светлая", Sun], ["dark", "Тёмная", Moon]] as const;
const palettes = [[215, "Океан"], [265, "Ирис"], [161, "Мята"], [337, "Ягода"]] as const;
type Theme = { mode: typeof modes[number][0]; hue: number };
const key = "moneystat.appearance.v1";
const defaults: Theme = { mode: "system", hue: 215 };
const system = window.matchMedia("(prefers-color-scheme: dark)");

function read(): Theme {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (value && modes.some(([mode]) => mode === value.mode) &&
      Number.isInteger(value.hue) && value.hue >= 0 && value.hue <= 359)
      return { mode: value.mode, hue: value.hue };
  } catch { /* Storage may be disabled. */ }
  return defaults;
}

let current = read();
function apply() {
  const { hue, mode } = current;
  const dark = mode === "dark" || (mode === "system" && system.matches);
  const root = document.documentElement;
  root.dataset.theme = dark ? "dark" : "light";
  root.style.setProperty("--hue", String(hue));
  // Yellow, green and cyan have higher luminance at the same HSL lightness.
  const lightness = hue >= 36 && hue <= 195 ? 26 :
    hue >= 18 && hue < 36 || hue > 195 && hue < 210 ? 34 :
    hue > 280 && hue < 330 ? 39 : 44;
  root.style.setProperty("--tone", lightness + "%");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#101421" : "#f4f6fb");
}
apply();
system.addEventListener("change", apply);

export default function Appearance() {
  const [theme, setTheme] = useState(current);
  const [saved, setSaved] = useState(true);
  function change(next: Theme) {
    current = next;
    apply();
    setTheme(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setSaved(true);
    } catch { setSaved(false); }
  }
  return <section className="panel appearance" aria-label="Оформление">
    <div className="appearance-title"><h2>Оформление</h2>
      <button type="button" onClick={() => change(defaults)}>Сбросить</button>
    </div>
    <div className="modes" role="group" aria-label="Тема">
      {modes.map(([mode, label, Icon]) =>
        <button type="button" key={mode} aria-pressed={mode === theme.mode} onClick={() => change({ ...theme, mode })}>
          <Icon size={17} aria-hidden />{label}
        </button>)}
    </div>
    <div className="swatches" role="group" aria-label="Цвет акцента">
      {palettes.map(([hue, label]) =>
        <button type="button" key={hue} aria-pressed={hue === theme.hue} onClick={() => change({ ...theme, hue })}>
          <span style={{ background: 'linear-gradient(135deg, hsl(' + hue + ',78%,48%), hsl(' + (hue - 22) + ',85%,65%))' }}>
            {theme.hue === hue && <Check size={17} strokeWidth={3} aria-hidden />}
          </span>{label}
        </button>)}
    </div>
    <label className="hue-picker">Свой оттенок
      <input type="range" min="0" max="359" value={theme.hue} aria-valuetext={theme.hue + "°"}
        onChange={event => change({ ...theme, hue: event.target.valueAsNumber })} />
    </label>
    {!saved && <p role="status">Выбор действует до закрытия приложения.</p>}
  </section>;
}
