import { canSync, profileId, type AuthSession } from "./authClient";
import { validate, type State } from "./model";
import { db, syncState, profileMutationEvent, profileChangedEvent, type SyncMeta } from "./store";
import { same } from "../server/src/syncModel";

// Separate from both the old unscoped "state" and every signed-in profile.
export const deviceKey = "device:v1";
const modeKey = "moneystat.device-mode.v1";
export function usesDevice() {
  try { return localStorage.getItem(modeKey) === "1"; } catch { return false; }
}
export function rememberDevice(enabled: boolean) {
  if (enabled) localStorage.setItem(modeKey, "1");
  else localStorage.removeItem(modeKey);
}

export function combine(target: State, source: State): State {
  validate(target);
  validate(source);
  const next = structuredClone(target);
  // Keep the account's existing exchange rates and category appearance.
  next.rates = { ...source.rates, ...target.rates };
  const names = new Map(next.categories.map(c => [c.kind + ":" + c.name.trim().toLowerCase(), c.id]));
  const categories = new Map<string, string>();
  const conflict = () => Error("Совпали идентификаторы разных данных. Перенос остановлен, обе базы сохранены.");
  const accounts = new Map(next.accounts.map(a => [a.id, a]));
  for (const a of source.accounts) {
    const old = accounts.get(a.id);
    if (old && !same(old, a)) throw conflict();
    if (!old) next.accounts.push({ ...a });
  }
  const byId = new Map(next.categories.map(c => [c.id, c]));
  for (const c of source.categories) {
    const old = byId.get(c.id);
    if (old && !same(old, c)) throw conflict();
    const name = c.kind + ":" + c.name.trim().toLowerCase();
    const id = old?.id ?? names.get(name) ?? c.id;
    categories.set(c.id, id);
    if (!old && !names.has(name)) {
      next.categories.push({ ...c });
      names.set(name, id);
    }
  }
  const entries = new Map(next.entries.map(e => [e.id, e]));
  const external = new Set(next.entries.map(e => e.externalId).filter(Boolean));
  for (const e of source.entries) {
    const row = e.categoryId ? { ...e, categoryId: categories.get(e.categoryId) } : e;
    const old = entries.get(e.id);
    if (old && !same(old, row)) throw conflict();
    if (old) continue;
    if (e.externalId && external.has(e.externalId)) throw conflict();
    if (e.externalId) external.add(e.externalId);
    next.entries.push({ ...row });
  }
  validate(next);
  return next;
}

export type Transfer = { key: string; source: State; target: State; added: number; accounts: number };

function personalKey(session: AuthSession) {
  if (session.space) throw Error("Откройте личные счета.");
  if (!canSync(session)) throw Error("Подтвердите почту.");
  return "profile:" + profileId(session);
}

async function readPair(key: string) {
  const source = (await db.data.get(deviceKey))?.value;
  const target = (await db.data.get(key))?.value;
  const meta: SyncMeta | null = JSON.parse((await db.meta.get("sync:" + key))?.value ?? "null");
  if (!source) throw Error("Локальная база не найдена.");
  if (!target || !meta?.consent || !meta.base || !same(meta.base, await syncState(key, target)))
    throw Error("Сначала завершите синхронизацию личных счетов.");
  return { source, target, meta };
}

export async function previewTransfer(session: AuthSession): Promise<Transfer> {
  const key = personalKey(session);
  return db.transaction("r", db.data, db.meta, async () => {
    const { source, target } = await readPair(key);
    const previous = await db.meta.get("device-import:" + key);
    if (previous && same(JSON.parse(previous.value), source))
      throw Error("Эта версия локальной базы уже перенесена в профиль. Проверьте статус синхронизации.");
    const combined = combine(target, source);
    return { key, source, target, added: combined.entries.length - target.entries.length,
      accounts: combined.accounts.length - target.accounts.length };
  });
}

export async function confirmTransfer(session: AuthSession, preview: Transfer) {
  const key = personalKey(session);
  if (preview.key !== key) throw Error("Аккаунт изменился. Откройте просмотр заново.");
  await db.transaction("rw", db.data, db.meta, async () => {
    const { source, target, meta } = await readPair(key);
    if (!same(preview.source, source) || !same(preview.target, target))
      throw Error("Данные изменились. Проверьте перенос заново.");
    const receipt = "device-import:" + key;
    const imported = await db.meta.get(receipt);
    if (imported && same(JSON.parse(imported.value), source)) throw Error("Данные уже перенесены.");
    const next = combine(target, source);
    const backupsKey = "backups:" + key;
    const backups = JSON.parse((await db.meta.get(backupsKey))?.value ?? "[]");
    backups.push({ at: new Date().toISOString(), state: target });
    await db.meta.put({ key: backupsKey, value: JSON.stringify(backups.slice(-5)) });
    await db.data.put({ key, value: next });
    const authors = Object.assign(Object.create(null), meta.entryAuthors);
    for (const entry of next.entries) authors[entry.id] ??= session.user.id;
    await db.meta.put({ key: "sync:" + key, value: JSON.stringify({ ...meta, entryAuthors: authors }) });
    await db.meta.put({ key: receipt, value: JSON.stringify(source) });
  });
  // The ordinary sync loop owns delivery, retries and server confirmation.
  if (typeof window !== "undefined") for (const event of [profileChangedEvent, profileMutationEvent])
    window.dispatchEvent(new CustomEvent(event, { detail: key }));
}
