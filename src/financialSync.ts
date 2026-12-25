import { serverUrl, type AuthSession } from "./authClient";
import { profileStore } from "./store";
import { mergeStates, same, type Snapshot } from "../server/src/syncModel";
import { checkedRules, hasExtendedIntervals, withRules } from "../server/src/monthlyRules";
import { validate } from "./model";

export class SyncError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}
async function request(session: AuthSession, body?: object): Promise<{ status: number; snapshot: Snapshot | null; schedulesSupported: boolean; intervalsSupported: boolean }> {
  let response: Response;
  try {
    const path = session.space ? `/v1/families/${encodeURIComponent(session.space.id)}/sync` : "/v1/sync";
    response = await fetch(`${serverUrl(session.server)}${path}`, { cache: "no-store", method: body ? "POST" : "GET", signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${session.token}`, "X-MoneyStat-Schedule-Intervals": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new SyncError(0, "Нет связи с сервером. Вы временно работаете офлайн. Изменения сохранены и будут синхронизированы при следующем подключении."); }
  const value = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 409) {
    const message = response.status >= 500 || response.status === 404
      ? "Сервер синхронизации недоступен. Вы временно работаете офлайн. Изменения сохранены; при восстановлении связи обмен продолжится."
      : response.status === 413 ? "База превышает лимит отправки 10 МБ. Локальные данные сохранены."
      : value.error || "Сервер не выполнил синхронизацию. Данные сохранены локально; повторим попытку.";
    throw new SyncError(response.status, message, typeof value.code === "string" ? value.code : undefined);
  }
  const snapshot = value.snapshot;
  if (snapshot !== null) {
    if (!snapshot || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 || typeof snapshot.updatedAt !== "string") throw new SyncError(500, "Некорректный ответ сервера. Локальные данные сохранены.");
    validate(snapshot.state);
    snapshot.state = withRules(snapshot.state, checkedRules(snapshot.monthlyRules === undefined ? [] : snapshot.monthlyRules));
  }
  return { status: response.status, snapshot, schedulesSupported: Array.isArray(snapshot?.monthlyRules), intervalsSupported: value.scheduleIntervals === true };
}

export async function synchronize(session: AuthSession, store: ReturnType<typeof profileStore>): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { local, meta } = await store.syncInfo();
    const { snapshot: remote, schedulesSupported, intervalsSupported } = await request(session);
    if (!meta.consent) throw new SyncError(428, "Подтвердите загрузку прежней базы в аккаунт. После подтверждения обмен будет автоматическим.");
    if (remote && !schedulesSupported && (local.monthlyRules || meta.base?.monthlyRules))
      throw new SyncError(422, "Обновите сервер MoneyStat для синхронизации автоплатежей. Данные сохранены локально.");
    if (!intervalsSupported && (hasExtendedIntervals(local.monthlyRules) || hasExtendedIntervals(meta.base?.monthlyRules) || hasExtendedIntervals(remote?.state.monthlyRules)))
      throw new SyncError(426, "Обновите сервер MoneyStat для синхронизации платежей раз в полгода или год. Локальные данные сохранены.");
    let next = local;
    let replace = false;
    if (remote) {
      if (meta.base) next = mergeStates(meta.base, local, remote.state);
      else if (meta.pristine && same(meta.pristine, local)) { next = remote.state; replace = true; }
      else if (!same(local, remote.state)) next = mergeStates({ version: 1, accounts: [], categories: [], entries: [], rates: {} }, local, remote.state);
    } else if (meta.base) throw new SyncError(503, "Серверная база исчезла. Локальная копия сохранена; требуется проверить восстановление сервера.");
    if (remote && same(next, remote.state)) { await store.acceptSnapshot(local, remote, replace); return; }
    const { monthlyRules = [], ...state } = next;
    const result = await request(session, { revision: remote?.revision ?? 0, state, ...(session.space?.role === "member" ? {} : { monthlyRules }) });
    if (result.status === 409) continue;
    if (!result.snapshot) throw new SyncError(500, "Сервер не подтвердил сохранение.");
    if (monthlyRules.length && !result.snapshot.state.monthlyRules)
      throw new SyncError(422, "Сервер не подтвердил расписание. Обновите API MoneyStat. Правила сохранены локально.");
    await store.acceptSnapshot(local, result.snapshot, replace);
    return;
  }
  throw new SyncError(429, "Серверная база активно изменяется. Локальные записи сохранены; обмен повторится автоматически.");
}
