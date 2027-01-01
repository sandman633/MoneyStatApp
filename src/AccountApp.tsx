import { syncWidget } from "./widgetRoute";
import { rememberDevice, usesDevice } from "./deviceProfile";
import DeviceTransfer from "./DeviceTransfer";
import Appearance from "./Appearance";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { Leaf, LogOut, Mail, RefreshCw } from "lucide-react";
import App from "./App";
import { ApiError, authRequest, canSync, defaultServer, familyAccessRevokedEvent, isAuthUser, profileId, readSession, saveSession, serverUrl, type AuthSession } from "./authClient";
import { legacyPreview, resolveLegacy, selectProfile } from "./store";
import "./auth.css";
const FamilyPanel = lazy(() => import("./FamilyPanel"));
import type { FamilySummary } from "../server/src/familyTypes";

export default function AccountApp() {
  const [session, setSession] = useState(readSession);
  const [local, setLocal] = useState(usesDevice);
  const [reauth, setReauth] = useState(false);
  const [status, setStatus] = useState("");
  const [spaceNotice, setSpaceNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [openedProfile, setOpenedProfile] = useState("");
  const [legacy, setLegacy] = useState<{ accounts: number; entries: number } | null>(null);
  const current = useRef(session);
  current.current = session;

  useEffect(() => {
    const revoked = (event: Event) => {
      const active = current.current;
      if (!active?.space || (event as CustomEvent).detail?.profile !== `profile:${profileId(active)}`) return;
      const updated = { ...active }; delete updated.space;
      try {
        saveSession(updated); setSession(updated);
        setSpaceNotice("Доступ к семье прекращён. Открыты личные счета. Локальная копия и неотправленные записи доступны для экспорта в настройках семей.");
      } catch { setError("Доступ к семье прекращён. Не удалось переключить локальный профиль; данные сохранены."); }
    };
    window.addEventListener(familyAccessRevokedEvent, revoked);
    return () => window.removeEventListener(familyAccessRevokedEvent, revoked);
  }, []);

  useEffect(() => {
    if (!session) { setReady(false); return; }
    let cancelled = false;
    selectProfile(profileId(session));
    setReady(false); setError("");
    (session.space ? Promise.resolve(null) : legacyPreview()).then((preview) => { if (!cancelled) { setLegacy(preview); setOpenedProfile(profileId(session)); setReady(true); } })
      .catch(() => { if (!cancelled) setError("Не удалось открыть профиль. Локальные данные сохранены. Попробуйте перезапустить приложение."); });
    return () => { cancelled = true; };
  }, [session?.server, session?.user.id, session?.space?.id]);

  async function refresh(active: AuthSession) {
    try {
      const result = await authRequest(active.server, "me", undefined, active.token);
      if (!isAuthUser(result.user) || result.user.id !== active.user.id) throw Error("Неверный ответ сервера.");
      if (current.current?.token !== active.token || profileId(current.current) !== profileId(active)) return;
      const ttl = typeof result.expiresIn === "number" && result.expiresIn > 0 ? result.expiresIn : 30 * 86400;
      const updated = { ...current.current, user: result.user, emailEnabled: result.emailEnabled !== false, expiresAt: Date.now() + ttl * 1000 };
      saveSession(updated); setSession(updated);
      setStatus(updated.emailEnabled === false ? "Автоматический обмен с сервером включён." : result.user.emailVerified ? "Почта подтверждена. Автоматический обмен с сервером включён." : "Подтвердите почту: синхронизация начнётся после подтверждения, записи пока сохраняются на устройстве.");
    } catch (cause) {
      if (current.current?.token !== active.token || profileId(current.current) !== profileId(active)) return;
      setStatus(cause instanceof ApiError && cause.status === 401 ? "Серверная сессия истекла. Локальная работа доступна; для подключения войдите снова." : "Сервер недоступен. Работаем с локальными данными без ограничения по времени.");
    }
  }
  useEffect(() => {
    if (!session) return;
    const refreshCurrent = () => { if (current.current) void refresh(current.current); };
    refreshCurrent();
    window.addEventListener("online", refreshCurrent);
    window.addEventListener("focus", refreshCurrent);
    return () => { window.removeEventListener("online", refreshCurrent); window.removeEventListener("focus", refreshCurrent); };
  }, [session?.server, session?.user.id, session?.token]);

  async function acceptSession(value: AuthSession) {
    // Persist before mounting App; passwords are never stored in the UI.
    saveSession(value); rememberDevice(false); setLocal(false); setLegacy(null); setStatus(""); setSession(value); setReauth(false);
  }
  async function logout() {
    if (!session || busy) return;
    const previous = session;
    try { saveSession(null); } catch { setError("Не удалось завершить локальный вход."); return; }
    setSession(null); setReady(false); setLegacy(null); setStatus(""); setSpaceNotice(""); setError("");
    void authRequest(previous.server, "logout", {}, previous.token).catch(() => undefined);
  }
  async function chooseLegacy(importData: boolean) {
    setBusy(true); setError("");
    try { await resolveLegacy(importData); setLegacy(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось привязать данные."); }
    finally { setBusy(false); }
  }
  async function changeSpace(space?: FamilySummary, reason = "") {
    const active = current.current;
    if (!active || active.user.id !== session?.user.id || active.server !== session.server) return;
    const updated = { ...active };
    if (space) updated.space = space; else delete updated.space;
    saveSession(updated); setSession(updated); setLegacy(null); setSpaceNotice(reason); setError("");
  }
  const profileVisible = session ? !reauth && ready && openedProfile === profileId(session) && !legacy : local;
  useEffect(() => { if (!profileVisible) syncWidget([]); }, [profileVisible]);
  if (!session && local) return <App key="device" accountPanel={
    <section className="panel account-panel">
      <h2>На этом устройстве</h2>
      <p>Без регистрации и сетевого обмена. Экспортируйте JSON для резервной копии.</p>
      <p className="help">Для переноса войдите или создайте аккаунт и откройте «Настройки → Данные с этого устройства». До согласия на перенос база останется здесь.</p>
      <button className="primary" onClick={() => { rememberDevice(false); setLocal(false); }}>Войти или создать аккаунт</button>
    </section>
  } />;
  if (!session || reauth) return <AuthForm onLocal={session ? undefined : () => { rememberDevice(true); setLocal(true); }} initialServer={session?.server ?? defaultServer} onLogin={acceptSession} onBack={session ? () => setReauth(false) : undefined} />;
  if (!ready || openedProfile !== profileId(session) || legacy) return <main className="auth-shell"><section className="auth-card">
    <Leaf aria-hidden="true" /><h1>{legacy ? "На устройстве есть прежняя база" : "Открываем профиль…"}</h1>
    {legacy && <><p>Счетов: {legacy.accounts}. Операций: {legacy.entries}. Привязать их к {session.user.email}?</p><p>После подтверждения вся база будет загружена на {session.server}. Локальная копия сохранится. {!canSync(session) && "Для отправки требуется подтверждённая почта. "}Если связи нет, загрузка продолжится при подключении.</p>
      <button disabled={busy} onClick={() => void chooseLegacy(true)}>Подтвердить привязку данных</button>
      <button disabled={busy} onClick={() => void chooseLegacy(false)}>Начать с пустой базы</button></>}
    {error && <p role="alert">{error}</p>}<button disabled={busy} onClick={() => void logout()}>Выйти из аккаунта</button>
  </section></main>;

  const accountPanel = <><section className="panel account-panel">
    <h2>Аккаунт</h2><p><strong>{session.user.displayName}</strong><br />{session.user.email}</p>
    {session.emailEnabled !== false && <p>{session.user.emailVerified ? "Почта подтверждена" : "Почта не подтверждена"}</p>}
    <p className="help">Личные и семейные счета находятся в отдельных пространствах. Каждое сохранение запускает обмен с сервером. При отсутствии связи изменения сохраняются локально до подключения.</p>
    <div className="account-actions">
      {!canSync(session) && <button disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await authRequest(session.server, "resend-verification", {}, session.token); setStatus("Письмо запрошено. Проверьте почту; повторная отправка доступна через минуту."); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось отправить письмо."); }
        finally { setBusy(false); }
      }}><Mail size={16} />Отправить подтверждение</button>}
      <button disabled={busy} onClick={async () => { setBusy(true); try { await refresh(session); } finally { setBusy(false); } }}><RefreshCw size={16} />Проверить аккаунт</button>
      <button disabled={busy} onClick={() => setReauth(true)}>Войти заново</button>
      <button disabled={busy} onClick={() => void logout()}><LogOut size={16} />Выйти из аккаунта</button>
    </div>
    {status && <p className="account-status">{status}</p>}{error && <p role="alert">{error}</p>}
    <p className="help">При выходе локальные записи сохранятся для следующего входа в этот аккаунт. На общем устройстве используйте отдельный профиль ОС.</p>
  </section>{!session.space && <DeviceTransfer session={session} />}<Suspense fallback={<section className="panel">Загружаем настройки семьи…</section>}><FamilyPanel session={session} onSpace={changeSpace} /></Suspense></>;
  return <App key={profileId(session)} accountPanel={accountPanel} spaceNotice={spaceNotice} syncSession={session} emailVerified={session.user.emailVerified} accountNotice={status || (!canSync(session) ? "Почта не подтверждена. Локальная работа доступна." : "")} />;
}

function AuthForm({ initialServer, onLogin, onBack, onLocal }: { onLocal?: () => void; initialServer: string; onLogin: (session: AuthSession) => Promise<void>; onBack?: () => void }) {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [server, setServer] = useState(initialServer);
  const [emailPolicy, setEmailPolicy] = useState<{ server: string; enabled: boolean }>();
  const emailEnabled = emailPolicy?.server === server && emailPolicy.enabled;
  useEffect(() => {
    let cancelled = false;
    void authRequest(server, "capabilities").then(result => {
      if (!cancelled) setEmailPolicy({ server, enabled: result.emailEnabled !== false });
    }).catch(error => {
      // Older API has no capabilities endpoint; keep its original mail behavior.
      if (!cancelled && error instanceof ApiError && error.status === 404) setEmailPolicy({ server, enabled: true });
    });
    return () => { cancelled = true; };
  }, [server]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const title = mode === "register" ? "Создать аккаунт" : mode === "forgot" ? "Восстановить доступ" : "Войти в MoneyStat";
  function changeMode(next: typeof mode) { setMode(next); setPassword(""); setConfirm(""); setError(""); setNotice(""); }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    setError(""); setNotice("");
    if (mode === "register" && password !== confirm) { setError("Пароли не совпадают."); return; }
    setBusy(true);
    try {
      const base = serverUrl(server);
      if (mode === "register") {
        const result = await authRequest(base, "register", { email, password, displayName: name });
        setMode("login"); setPassword(""); setConfirm("");
        setNotice(`${result.message} Войдите в аккаунт.${result.emailEnabled === false ? "" : " Для переноса данных подтвердите почту."}`);
      } else if (mode === "forgot") {
        const result = await authRequest(base, "forgot-password", { email });
        setNotice(String(result.message));
      } else {
        const result = await authRequest(base, "login", { email, password });
        if (!isAuthUser(result.user) || typeof result.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(result.token) || typeof result.expiresIn !== "number" || result.expiresIn <= 0) throw Error("Сервер вернул некорректный ответ.");
        await onLogin({ server: base, token: result.token, user: result.user, emailEnabled: result.emailEnabled !== false, expiresAt: Date.now() + result.expiresIn * 1000 });
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось выполнить запрос."); }
    finally { setBusy(false); }
  }
  return <main className="auth-shell"><section className="auth-card">
    <div className="auth-brand"><Leaf aria-hidden="true" />MoneyStat</div><h1>{title}</h1>
    {onLocal && mode === "login" && <div className="device-choice">
      <button disabled={busy} onClick={() => {
        try { onLocal(); } catch { setError("Разрешите хранение данных на устройстве."); }
      }}>Продолжить без регистрации</button>
      <p className="help">Данные останутся на этом устройстве. Позже их можно перенести в аккаунт.</p>
    </div>}
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        {mode === "register" && <label>Ваше имя<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required /></label>}
        <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required /></label>
        {mode !== "forgot" && <label>Пароль<input aria-label="Пароль" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} minLength={15} maxLength={128} required /><small>От 15 до 128 символов. Можно использовать длинную фразу.</small></label>}
        {mode === "register" && <label>Повторите пароль<input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required /></label>}
        <details><summary>Адрес сервера</summary><label>Сервер MoneyStat<input type="url" value={server} onChange={(event) => { setEmailPolicy(undefined); setServer(event.target.value); if (mode === "forgot") changeMode("login"); }} required /></label><p className="help">Для первого входа нужен запущенный сервер. В разработке он работает на этом компьютере.</p></details>
        {error && <p role="alert" className="auth-error">{error}</p>}{notice && <p role="status" className="auth-notice">{notice}</p>}
        <button type="submit" className="auth-primary">{busy ? "Подождите…" : mode === "register" ? "Зарегистрироваться" : mode === "forgot" ? "Отправить письмо" : "Войти"}</button>
      </fieldset>
    </form>
    <div className="auth-links">
      {mode !== "login" && <button disabled={busy} onClick={() => changeMode("login")}>Уже есть аккаунт? Войти</button>}
      {mode !== "register" && <button disabled={busy} onClick={() => changeMode("register")}>Создать аккаунт</button>}
      {mode === "login" && emailEnabled && <button disabled={busy} onClick={() => changeMode("forgot")}>Забыли пароль?</button>}
      {onBack && <button disabled={busy} onClick={onBack}>Вернуться к локальной работе</button>}
    </div>
    <details className="appearance-disclosure"><summary>Оформление</summary><Appearance /></details>
  </section></main>;
}
