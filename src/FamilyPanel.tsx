import { useEffect, useRef, useState } from "react";
import type { AuthSession } from "./authClient";
import { profileId } from "./authClient";
import type { FamilySummary } from "../server/src/familyTypes";
import type { Account } from "./model";
import { familyRequest } from "./familyClient";
import { synchronize } from "./financialSync";
import { db, storeForProfile } from "./store";
import { validate } from "./model";
import type { State } from "./model";

interface Preview { accounts: Account[]; entries: number; sourceRevision: number; targetRevision: number }
export default function FamilyPanel({ session, onSpace }: { session: AuthSession; onSpace: (space?: FamilySummary, reason?: string) => Promise<void> }) {
  const [families, setFamilies] = useState<FamilySummary[]>(() => {
    try { return JSON.parse(localStorage.getItem(`families:${session.server}:${session.user.id}`) ?? "[]"); } catch { return []; }
  });
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState("");
  const [joinToken, setJoinToken] = useState(() => new URLSearchParams(location.hash.slice(1)).get("invite") ?? "");
  const [invites, setInvites] = useState<{ id: string; expiresAt: string }[]>([]);
  const [direction, setDirection] = useState("to-family");
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pendingAction, setPendingAction] = useState<"transfer" | "delete">("transfer");
  const [archives, setArchives] = useState<{ key: string; value: State }[]>([]);
  const current = useRef(session); current.current = session;
  const spaceHandler = useRef(onSpace); spaceHandler.current = onSpace;
  const mounted = useRef(true);
  const key = `families:${session.server}:${session.user.id}`;
  const owned = families.find((item) => item.ownerId === session.user.id);
  const active = session.space;
  const ownerSpace = active?.role === "owner" ? active : !active ? owned : undefined;

  async function syncSpaces(personalOnly = false) {
    const personal = { ...session }; delete personal.space;
    const scopes = [personal, ...(!personalOnly && ownerSpace ? [{ ...session, space: ownerSpace }] : [])];
    for (const scope of scopes) {
      const target = storeForProfile(profileId(scope), session.user.id);
      if (navigator.locks) await navigator.locks.request(`moneystat-sync:${target.key}`, () => synchronize(scope, target));
      else await synchronize(scope, target);
    }
  }

  async function refresh() {
    if (!current.current.user.emailVerified) return;
    try {
      const response = await familyRequest(current.current);
      if (!mounted.current) return;
      const list = response.families as FamilySummary[];
      if (!Array.isArray(list)) throw Error("Сервер вернул неверный список семей.");
      setFamilies(list); localStorage.setItem(key, JSON.stringify(list));
      const selected = current.current.space;
      if (selected && !list.some((item) => item.id === selected.id)) {
        await spaceHandler.current(undefined, "Доступ к семье прекращён. Локальная копия и неотправленные изменения сохранены отдельно. Открыты личные счета. Экспорт прежней копии доступен в настройках семей.");
      } else if (selected) {
        const updated = list.find((item) => item.id === selected.id)!;
        if (JSON.stringify(updated) !== JSON.stringify(selected)) await spaceHandler.current(updated);
      }
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "Не удалось обновить семьи."); }
  }
  useEffect(() => {
    mounted.current = true; void refresh();
    const run = () => void refresh();
    window.addEventListener("online", run); window.addEventListener("focus", run);
    return () => { mounted.current = false; window.removeEventListener("online", run); window.removeEventListener("focus", run); };
  }, [session.user.emailVerified]);
  async function action(work: () => Promise<void>) {
    if (busy) return; setBusy(true); setError(""); setMessage("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось выполнить действие."); }
    finally { if (mounted.current) setBusy(false); }
  }
  const join = async () => {
    const information = await familyRequest(session, "/preview-invite", { token: joinToken.trim() });
    if (!confirm(`Вступить в семью «${information.name}»? Участники видят все семейные счета и операции; ваши личные счета останутся личными.`)) return;
    const response = await familyRequest(session, "/accept-invite", { token: joinToken.trim() });
    history.replaceState(null, "", location.pathname + location.search);
    setJoinToken(""); await refresh(); await onSpace(response.family as FamilySummary);
  };
  async function prepare(deleting = false) {
    if (!ownerSpace) return;
    // Move only server-confirmed history. Unsent local edits are synchronized first.
    await syncSpaces();
    const base = `/${ownerSpace.id}`;
    const response = await familyRequest(session, `${base}/${deleting ? "delete-preview" : "transfer-preview"}`, deleting ? {} : { accountId, direction });
    setPendingAction(deleting ? "delete" : "transfer"); setPreview(response as Preview);
  }
  return <section className="panel family-panel">
    <h2>Пространства и семья</h2>
    <label>Текущее пространство<select value={active?.id ?? "personal"} disabled={busy} onChange={(event) => void action(() => onSpace(families.find((item) => item.id === event.target.value)))}>
      <option value="personal">Личные счета</option>{families.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.role === "owner" ? "глава" : "участник"}</option>)}
    </select></label>
    <p>Личные счета видны только вам. В семье участники видят все семейные счета и историю.</p>
    {!session.user.emailVerified && <p>Подтвердите почту для управления семьёй.</p>}
    {!owned && <form onSubmit={(event) => { event.preventDefault(); void action(async () => {
      const response = await familyRequest(session, "", { name }); await refresh(); await onSpace(response.family as FamilySummary);
    }); }}><label>Название своей семьи<input required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label><button disabled={busy || !session.user.emailVerified}>Создать семью</button></form>}
    <label>Код приглашения<input value={joinToken} onChange={(event) => setJoinToken(event.target.value)} autoComplete="off" /></label>
    <button disabled={busy || !joinToken || !session.user.emailVerified} onClick={() => void action(join)}>Принять приглашение</button>
    <button disabled={busy || !session.user.emailVerified} onClick={() => void action(refresh)}>Обновить семьи</button>
    {active && <><h3>{active.name}</h3><ul>{active.members.map((member) => <li key={member.userId}>{member.displayName} · {member.role === "owner" ? "глава" : "участник"}
      {active.role === "owner" && member.role !== "owner" && <button disabled={busy} onClick={() => void action(async () => {
        if (!confirm(`Исключить ${member.displayName}? Его операции останутся в семейной истории.`)) return;
        await familyRequest(session, `/${active.id}/remove-member`, { userId: member.userId });
        const response = await familyRequest(session); const next = (response.families as FamilySummary[]).find((item) => item.id === active.id); await onSpace(next);
      })}>Исключить {member.displayName}</button>}</li>)}</ul>
      {active.role === "member" && <button disabled={busy} onClick={() => void action(async () => {
        if (!confirm("Выйти из семьи? Семейные счета останутся у главы, ваши записи сохранятся в истории.")) return;
        await familyRequest(session, `/${active.id}/leave`, {}); await onSpace();
      })}>Выйти из семьи</button>}
    </>}
    {ownerSpace && <>
      <button disabled={busy} onClick={() => void action(async () => {
        const response = await familyRequest(session, `/${ownerSpace.id}/invite`, {}); setInvite(String(response.token));
        setInvites((await familyRequest(session, `/${ownerSpace.id}/invites`)).invites);
      })}>Пригласить участника</button>
      {invite && <div><p>Одноразовое приглашение действует 7 дней. Передайте код приглашённому пользователю.</p><label>Созданный код приглашения<input readOnly value={invite} /></label>
        {location.protocol !== "file:" && <label>Ссылка приглашения<input readOnly value={`${location.origin}${location.pathname}#invite=${invite}`} /></label>}</div>}
      <button disabled={busy} onClick={() => void action(async () => { setInvites((await familyRequest(session, `/${ownerSpace.id}/invites`)).invites); })}>Активные приглашения</button>
      {invites.map((item) => <div key={item.id}>До {new Date(item.expiresAt).toLocaleDateString("ru-RU")} <button disabled={busy} onClick={() => void action(async () => {
        await familyRequest(session, `/${ownerSpace.id}/revoke-invite`, { inviteId: item.id }); setInvites(invites.filter((row) => row.id !== item.id)); setInvite("");
      })}>Отозвать приглашение</button></div>)}
      <h3>Перемещение своих счетов</h3>
      <label>Направление<select value={direction} onChange={(event) => { setDirection(event.target.value); setAccounts([]); setAccountId(""); setPreview(null); }}>
        <option value="to-family">Из личных в свою семью</option><option value="to-personal">Из своей семьи в личные</option>
      </select></label>
      <button disabled={busy} onClick={() => void action(async () => {
        await syncSpaces();
        const personal = await fetch(`${session.server}/v1/sync`, { headers: { Authorization: `Bearer ${session.token}` } });
        if (!personal.ok) throw Error("Не удалось прочитать личные счета.");
        const response = direction === "to-family" ? await personal.json() : await familyRequest(session, `/${ownerSpace.id}/sync`);
        const list = response.snapshot?.state.accounts ?? []; setAccounts(list); setAccountId(list[0]?.id ?? "");
      })}>Загрузить счета для переноса</button>
      {!!accounts.length && <><label>Переносимый счёт<select value={accountId} onChange={(event) => { setAccountId(event.target.value); setPreview(null); }}>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</select></label>
        <button disabled={busy} onClick={() => void action(() => prepare())}>Предварительный просмотр переноса</button></>}
      <button disabled={busy} onClick={() => void action(() => prepare(true))}>Удалить свою семью</button>
      {preview && <div className="family-preview"><h3>{pendingAction === "delete" ? "Возврат счетов при удалении семьи" : "Будут перенесены счета с историей"}</h3>
        <ul>{preview.accounts.map((account) => <li key={account.id}>{account.name} · {account.currency}</li>)}</ul><p>Операций: {preview.entries}. Счета, связанные переводами, перемещаются вместе. Суммы не пересчитываются; используются курсы целевого пространства. После переноса операция не становится доходом или расходом.</p>
        <button disabled={busy} onClick={() => void action(async () => {
          await familyRequest(session, `/${ownerSpace.id}/${pendingAction}`, { accountId, direction, sourceRevision: preview.sourceRevision, targetRevision: preview.targetRevision, requestId: crypto.randomUUID() });
          setPreview(null); setAccounts([]); await refresh();
          if (pendingAction === "delete") { await syncSpaces(true); await onSpace(); } else { await syncSpaces(); setMessage("Счета и история перемещены."); }
        })}>Подтвердить {pendingAction === "delete" ? "удаление семьи и возврат счетов" : "перенос счетов"}</button>
      </div>}
    </>}
    <button disabled={busy} onClick={() => void action(async () => {
      const prefix = `profile:${session.server}:${session.user.id}:family:`;
      const available = new Set(families.map((item) => item.id));
      const copies = await db.data.where("key").startsWith(prefix).toArray();
      setArchives(copies.filter((copy) => !available.has(copy.key.slice(prefix.length))));
      if (!copies.some((copy) => !available.has(copy.key.slice(prefix.length)))) setMessage("Недоступных локальных семейных копий нет.");
    })}>Копии недоступных семей</button>
    {archives.map((copy) => <button key={copy.key} onClick={() => {
      validate(copy.value);
      const url = URL.createObjectURL(new Blob([JSON.stringify(copy.value)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = `moneystat-family-archive-${Date.now()}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }}>Экспорт сохранённой копии · операций: {copy.value.entries.length}</button>)}
    {message && <p className="help">{message}</p>}{error && <p role="alert">{error}</p>}
    <p className="help">При смене пространства локальные записи остаются в его отдельной копии. Неотправленные записи исключённого участника не загружаются в семью.</p>
  </section>;
}
