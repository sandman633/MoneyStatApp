import { useEffect, useRef, useState } from "react";
import { familyAccessRevokedEvent, type AuthSession } from "./authClient";
import { profileMutationEvent, profileStore } from "./store";
import { same } from "../server/src/syncModel";
import { watchSync } from "./syncEvents";
import { synchronize, SyncError } from "./financialSync";
import { validate, type State } from "./model";

export default function FinancialSync({ session, onStatus }: { session: AuthSession; onStatus: (message: string) => void }) {
  const [store] = useState(profileStore);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Подключаемся к серверу…");
  const [consentNeeded, setConsentNeeded] = useState(false);
  const [last, setLast] = useState("");
  const [backups, setBackups] = useState<{ at: string; state: State }[] | null>(null);
  const active = useRef(session); active.current = session;
  const running = useRef(false);
  const queued = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryDelay = useRef(10000);
  const blocked = useRef(false);
  const mounted = useRef(true);
  const report = (text: string) => { if (mounted.current) { setMessage(text); onStatus(text); } };
  const runRef = useRef<() => Promise<void>>(async () => undefined);
  runRef.current = async () => {
    if (running.current) { queued.current = true; return; }
    if (retryTimer.current !== null) { clearTimeout(retryTimer.current); retryTimer.current = null; }
    queued.current = false;
    running.current = true; setBusy(true);
    try {
      const saved = await store.syncInfo();
      if (mounted.current) setLast(saved.meta.lastSync ?? "");
      const perform = () => synchronize(active.current, store);
      if (navigator.locks) await navigator.locks.request(`moneystat-sync:${store.key}`, perform);
      else await perform();
      if (!mounted.current) return;
      const { local, meta } = await store.syncInfo();
      blocked.current = false;
      retryDelay.current = 10000;
      setConsentNeeded(false); setLast(meta.lastSync ?? "");
      const dirty = !!meta.base && !same(local, meta.base);
      if (dirty) queued.current = true;
      report(dirty ? "Отправляем новые изменения на сервер…" :
        queued.current ? "Проверяем обновления с сервера…" : "Синхронизировано с сервером.");
    } catch (error) {
      blocked.current = true;
      if (!mounted.current) return;
      setConsentNeeded(error instanceof SyncError && error.status === 428);
      if (error instanceof SyncError && error.code === "family_access_revoked") window.dispatchEvent(new CustomEvent(familyAccessRevokedEvent, { detail: { profile: store.key } }));
      if (error instanceof SyncError && error.status === 401) report("Нужен повторный вход для синхронизации. Изменения сохранены локально и ожидают отправки.");
      else if (error instanceof SyncError && error.status === 403 && error.message.includes("почт")) report("Подтвердите почту. Изменения сохранены локально и будут отправлены после подтверждения.");
      else report(error instanceof Error ? error.message : "Синхронизация не выполнена. Изменения сохранены локально.");
      // Retry failed delivery only; successful idle clients do not poll the server.
      if (error instanceof SyncError && (error.status === 0 || error.status === 429 || error.status >= 500)) {
        retryTimer.current = setTimeout(() => { retryTimer.current = null; if (mounted.current) void runRef.current(); }, retryDelay.current);
        retryDelay.current = Math.min(retryDelay.current * 2, 60000);
      }
    } finally {
      running.current = false;
      if (mounted.current) {
        setBusy(false);
        if (queued.current) queueMicrotask(() => { if (mounted.current) void runRef.current(); });
      }
    }
  };
  useEffect(() => {
    mounted.current = true;
    const run = () => { void runRef.current(); };
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail !== store.key) return;
      if (!blocked.current) report("Изменения сохранены на устройстве. Отправляем на сервер…");
      run();
    };
    window.addEventListener("online", run);
    const offline = () => { blocked.current = true; report("Нет связи с сетью. Вы временно работаете офлайн. Изменения будут отправлены при следующем подключении к серверу."); };
    const visible = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("offline", offline); window.addEventListener("focus", run); window.addEventListener(profileMutationEvent, changed); document.addEventListener("visibilitychange", visible);
    return () => { mounted.current = false; if (retryTimer.current !== null) { clearTimeout(retryTimer.current); retryTimer.current = null; } window.removeEventListener("online", run); window.removeEventListener("offline", offline); window.removeEventListener("focus", run); window.removeEventListener(profileMutationEvent, changed); document.removeEventListener("visibilitychange", visible); };
  }, [store]);
  useEffect(() => {
    const run = () => { void runRef.current(); };
    run();
    if (session.user.emailVerified) return watchSync(session, run);
  }, [session.user.emailVerified, session.token, session.space?.id, session.server]);
  return <details className="financial-sync">
    <summary>Синхронизация {last ? `· ${new Date(last).toLocaleTimeString("ru-RU")}` : ""}</summary><p>Автоматически после каждого сохранения, при открытии и восстановлении связи. Локальная копия сохраняется всегда.</p>
    <p>{message}</p>{last && <p>Последний успешный обмен: {new Date(last).toLocaleString("ru-RU")}</p>}
    {consentNeeded && <><p>Подтверждая, вы разрешаете загрузить всю прежнюю финансовую базу в аккаунт {session.user.email} на {session.server}. Локальная копия останется на устройстве.</p>
      <button disabled={busy} onClick={async () => { await store.consent(); await runRef.current(); }}>Подтвердить загрузку на сервер</button></>}
    <button disabled={busy} onClick={() => void runRef.current()}>{busy ? "Синхронизация…" : "Синхронизировать"}</button>
    <button disabled={busy} onClick={async () => { try { setBackups(await store.backups()); } catch { report("Не удалось открыть локальные резервные копии."); } }}>Резервные копии обмена</button>
    {backups && <div>{!backups.length && <p>Копии появятся после первого успешного обмена.</p>}{backups.map((backup, index) => <button key={index} onClick={() => {
      try {
        validate(backup.state);
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup.state)], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = `moneystat-sync-${backup.at.replace(/[:.]/g, "-")}.json`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { report("Не удалось экспортировать резервную копию."); }
    }}>Скачать копию {new Date(backup.at).toLocaleString("ru-RU")} · {index + 1}</button>)}</div>}
  </details>;
}
