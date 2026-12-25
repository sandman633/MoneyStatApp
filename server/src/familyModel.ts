import { randomUUID } from "node:crypto";
import { AuthError } from "./auth-security.js";
import type { AuthUser } from "./auth-store.js";
import type { FamilyMember, FamilySummary } from "./familyTypes.js";
import { initialState, validate, type State } from "./financialModel.js";
import { requireIntervalSupport } from "./scheduleCompatibility.js";
import { checkedRules, withRules } from "./monthlyRules.js";
import { same, type Snapshot } from "./syncModel.js";
import { randomToken, sha256 } from "./security.js";

interface Family { id: string; name: string; ownerId: string; snapshot: Snapshot }
interface Invite { id: string; familyId: string; hash: string; expiresAt: number; revoked: boolean; consumedBy?: string }
export interface FamilyBook { families: Family[]; members: FamilyMember[]; invites: Invite[]; deletedIds: string[]; receipts: Record<string, { actor: string; result: Record<string, unknown> }> }
export const emptyFamilyBook = (): FamilyBook => ({ families: [], members: [], invites: [], deletedIds: [], receipts: {} });
export interface FamilyCommand { action: string; familyId?: string; body?: Record<string, unknown>; supportsIntervals?: boolean }
const denied = () => new AuthError(403, "Доступ к семье или действию запрещён. Локальные записи сохранены.");
const digest = (token: string) => sha256(token).toString("hex");
const nameKey = (kind: string, name: string) => `${kind}:${name.trim().toLowerCase()}`;
const snapshot = (state: State, old: Snapshot | null, actor: string): Snapshot => {
  validate(state);
  const authors: Record<string, string> = Object.assign(Object.create(null), old?.entryAuthors);
  const owners: Record<string, string> = Object.assign(Object.create(null), old?.accountOwners);
  for (const row of state.entries) authors[row.id] ??= actor;
  for (const row of state.accounts) owners[row.id] = actor;
  return { state, revision: (old?.revision ?? 0) + 1, updatedAt: new Date().toISOString(), entryAuthors: authors, accountOwners: owners };
};

export function executeFamily(book: FamilyBook, user: AuthUser, command: FamilyCommand, personal: Snapshot | null, now = Date.now()): { body: Record<string, unknown>; personal: Snapshot | null } {
  const body = command.body ?? {};
  const family = book.families.find((item) => item.id === command.familyId);
  const membership = book.members.find((item) => item.familyId === command.familyId && item.userId === user.id);
  const summary = (item: Family): FamilySummary => ({ id: item.id, name: item.name, ownerId: item.ownerId,
    role: item.ownerId === user.id ? "owner" : "member", members: book.members.filter((member) => member.familyId === item.id) });
  const result = (value: Record<string, unknown>) => {
    if (value.snapshot && family && family.ownerId !== user.id) {
      const current = value.snapshot as Snapshot;
      return { body: { ...value, snapshot: { ...current, state: withRules(current.state) } }, personal };
    }
    return { body: value, personal };
  };
  const requireFamily = (owner = false): Family => {
    if (!family || !membership) throw new AuthError(403, "Доступ к семье прекращён. Локальные записи сохранены.", "family_access_revoked");
    if (owner && family.ownerId !== user.id) throw denied();
    return family;
  };
  if (command.action === "list") return result({ families: book.families.filter((item) => book.members.some((member) => member.familyId === item.id && member.userId === user.id)).map(summary) });
  if (command.action === "create") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80) throw new AuthError(400, "Название семьи должно содержать от 1 до 80 символов.");
    if (book.families.some((item) => item.ownerId === user.id)) throw new AuthError(409, "У вас уже есть своя семья.");
    const state = initialState(); state.accounts[0]!.name = "Общий счёт";
    const created = { id: randomUUID(), ownerId: user.id, name, snapshot: snapshot(state, null, user.id) };
    book.families.push(created);
    book.members.push({ familyId: created.id, userId: user.id, role: "owner", displayName: user.displayName, email: user.email });
    return result({ family: summary(created) });
  }
  if (command.action === "preview-invite" || command.action === "accept-invite") {
    if (typeof body.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) throw new AuthError(400, "Приглашение недействительно.");
    const invite = book.invites.find((item) => item.hash === digest(body.token as string));
    const target = book.families.find((item) => item.id === invite?.familyId);
    if (!invite || !target || invite.revoked || invite.expiresAt <= now || (invite.consumedBy && (invite.consumedBy !== user.id || !book.members.some((item) => item.userId === user.id && item.familyId === target.id)))) throw new AuthError(400, "Приглашение использовано, отозвано или истекло.");
    if (command.action === "preview-invite") return result({ name: target.name, ownerName: book.members.find((item) => item.familyId === target.id && item.role === "owner")?.displayName });
    if (book.members.some((item) => item.familyId === target.id && item.userId === user.id)) return result({ family: summary(target) });
    if (book.members.some((item) => item.userId === user.id && item.role === "member")) throw new AuthError(409, "Вы уже участвуете в одной чужой семье. Сначала выйдите из неё.");
    book.members.push({ familyId: target.id, userId: user.id, role: "member", displayName: user.displayName, email: user.email });
    invite.consumedBy = user.id;
    return result({ family: summary(target) });
  }
  if (command.action === "invite") {
    const target = requireFamily(true), token = randomToken();
    const invite: Invite = { id: randomUUID(), familyId: target.id, hash: digest(token), expiresAt: now + 7 * 86400000, revoked: false };
    book.invites.push(invite);
    return result({ token, inviteId: invite.id, expiresAt: new Date(invite.expiresAt).toISOString() });
  }
  if (command.action === "invites") {
    const target = requireFamily(true);
    return result({ invites: book.invites.filter((item) => item.familyId === target.id && !item.revoked && !item.consumedBy && item.expiresAt > now).map(({ id, expiresAt }) => ({ id, expiresAt: new Date(expiresAt).toISOString() })) });
  }
  if (command.action === "revoke-invite") {
    const target = requireFamily(true);
    const invite = book.invites.find((item) => item.id === body.inviteId && item.familyId === target.id);
    if (!invite) throw new AuthError(404, "Приглашение не найдено.");
    invite.revoked = true; return result({ ok: true });
  }
  if (command.action === "leave" || command.action === "remove-member") {
    const target = requireFamily(command.action === "remove-member");
    const memberId = command.action === "leave" ? user.id : body.userId;
    if (memberId === target.ownerId) throw new AuthError(403, "Глава не может выйти или исключить себя. Можно удалить семью с возвратом счетов в личные.");
    book.members = book.members.filter((item) => !(item.familyId === target.id && item.userId === memberId));
    return result({ ok: true });
  }
  if (command.action === "read") {
    const target = requireFamily();
    if (target.ownerId === user.id) requireIntervalSupport(target.snapshot.state.monthlyRules, command.supportsIntervals !== false);
    return result({ snapshot: target.snapshot });
  }
  if (command.action === "write") {
    const target = requireFamily();
    const current = target.snapshot;
    if (target.ownerId === user.id) requireIntervalSupport(current.state.monthlyRules, command.supportsIntervals !== false);
    if (body.revision !== current.revision) return result({ conflict: true, snapshot: current });
    if (target.ownerId !== user.id && body.monthlyRules !== undefined &&
        !same(body.monthlyRules, current.state.monthlyRules ?? [])) throw denied();
    let rules = current.state.monthlyRules;
    if (body.monthlyRules !== undefined) {
      try { rules = checkedRules(body.monthlyRules); }
      catch { throw new AuthError(400, "Некорректное семейное расписание."); }
      if (target.ownerId === user.id) requireIntervalSupport(rules, command.supportsIntervals !== false);
    }
    if (!body.state || typeof body.state !== "object") throw new AuthError(400, "Нет данных семьи.");
    const next = withRules(structuredClone(body.state) as State, structuredClone(rules));
    try { validate(next); } catch { throw new AuthError(400, "Семейная база не прошла проверку."); }
    // Concurrent creation of an identically named category reuses the server ID.
    const knownIds = new Set(current.state.categories.map((item) => item.id));
    const categoryNames = new Map<string, string>(), replacements = new Map<string, string>();
    const categories = [...next.categories].sort((a, b) => Number(knownIds.has(b.id)) - Number(knownIds.has(a.id)));
    next.categories = categories.filter((category) => {
      const key = nameKey(category.kind, category.name), existing = categoryNames.get(key);
      if (existing && !knownIds.has(category.id)) { replacements.set(category.id, existing); return false; }
      categoryNames.set(key, category.id); return true;
    });
    for (const entry of next.entries) if (entry.categoryId && replacements.has(entry.categoryId)) entry.categoryId = replacements.get(entry.categoryId)!;
    for (const rule of next.monthlyRules ?? []) if (rule.categoryId && replacements.has(rule.categoryId))
      rule.categoryId = replacements.get(rule.categoryId)!;
    validate(next);
    const authors: Record<string, string> = Object.assign(Object.create(null), current.entryAuthors);
    const before = new Map(current.state.entries.map((item) => [item.id, item]));
    if (target.ownerId !== user.id) {
      if (!same(next.accounts, current.state.accounts) || !same(next.rates, current.state.rates)) throw denied();
      for (const category of current.state.categories) if (!next.categories.some((item) => item.id === category.id && same(item, category))) throw denied();
      const after = new Map(next.entries.map((item) => [item.id, item]));
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        const old = before.get(id), changed = after.get(id);
        if (same(old, changed)) continue;
        if (!old && (id.startsWith("monthly:") || changed?.externalId?.startsWith("monthly:"))) throw denied();
        if ((old && (authors[id] ?? target.ownerId) !== user.id) || (!old && authors[id] && authors[id] !== user.id) || old?.kind === "transfer" || changed?.kind === "transfer") throw denied();
      }
    }
    const names = new Set<string>();
    for (const category of next.categories) {
      const key = nameKey(category.kind, category.name);
      if (names.has(key)) throw new AuthError(400, "Название категории повторяется внутри одного типа.");
      names.add(key);
    }
    for (const entry of current.state.entries) authors[entry.id] ??= target.ownerId;
    for (const entry of next.entries) authors[entry.id] ??= user.id;
    if (same(next, current.state)) return result({ snapshot: current });
    target.snapshot = { ...snapshot(next, current, target.ownerId), entryAuthors: authors };
    return result({ snapshot: target.snapshot });
  }
  if (["transfer-preview", "delete-preview", "transfer", "delete"].includes(command.action)) {
    const receiptKey = typeof body.requestId === "string" ? `${user.id}:${body.requestId}` : "";
    if (receiptKey && book.receipts[receiptKey]) return result(book.receipts[receiptKey]!.result);
    const target = requireFamily(true);
    const previewOnly = command.action.endsWith("preview");
    if (!previewOnly && (!receiptKey || !/^[a-f0-9-]{36}$/i.test(String(body.requestId)))) throw new AuthError(400, "Некорректный идентификатор перемещения.");
    const deleting = command.action.startsWith("delete");
    const toFamily = body.direction === "to-family";
    const source = deleting || !toFamily ? target.snapshot : personal;
    const destination = deleting || !toFamily ? personal : target.snapshot;
    if (!source) throw new AuthError(409, "Сначала синхронизируйте личную базу.");
    const selected = new Set<string>(deleting ? source.state.accounts.map((item) => item.id) : [String(body.accountId ?? "")]);
    if ([...selected].some((id) => !source.state.accounts.some((item) => item.id === id))) throw new AuthError(404, "Счёт не найден.");
    // Move the entire connected component so a transfer never crosses privacy boundaries.
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const entry of source.state.entries) if (entry.kind === "transfer" && (selected.has(entry.accountId) || selected.has(entry.toId!))) {
        for (const id of [entry.accountId, entry.toId!]) if (!selected.has(id)) { selected.add(id); expanded = true; }
      }
    }
    const moving = source.state.entries.filter((item) => selected.has(item.accountId));
    const preview = { accounts: source.state.accounts.filter((item) => selected.has(item.id)), entries: moving.length, sourceRevision: source.revision, targetRevision: destination?.revision ?? 0 };
    if (previewOnly) return result(preview);
    if (body.sourceRevision !== source.revision || body.targetRevision !== (destination?.revision ?? 0)) throw new AuthError(409, "Данные изменились. Обновите предварительный просмотр и подтвердите перемещение заново.");
    const moved = moveAccounts(source, destination, selected, user.id);
    if (command.action === "delete" || !toFamily) personal = moved.destination;
    else personal = moved.source;
    if (command.action === "delete") {
      book.deletedIds.push(target.id); book.families = book.families.filter((item) => item.id !== target.id);
      book.members = book.members.filter((item) => item.familyId !== target.id);
      book.invites = book.invites.filter((item) => item.familyId !== target.id);
    } else target.snapshot = toFamily ? moved.destination : moved.source;
    const value = { ok: true, accounts: preview.accounts.length, entries: preview.entries };
    book.receipts[receiptKey] = { actor: user.id, result: value };
    return { body: value, personal };
  }
  throw new AuthError(404, "Действие семьи не найдено.");
}

function moveAccounts(source: Snapshot, target: Snapshot | null, selected: Set<string>, owner: string): { source: Snapshot; destination: Snapshot } {
  const from = structuredClone(source.state);
  const to: State = target ? structuredClone(target.state) : { version: 1, accounts: [], categories: [], entries: [], rates: { RUB: 1 } };
  const accounts = new Map<string, string>(), categories = new Map<string, string>();
  for (const account of from.accounts.filter((item) => selected.has(item.id))) {
    const id = to.accounts.some((item) => item.id === account.id) ? randomUUID() : account.id;
    accounts.set(account.id, id); to.accounts.push({ ...account, id });
    to.rates[account.currency] ??= from.rates[account.currency]!;
  }
  const entries = from.entries.filter((item) => selected.has(item.accountId));
  for (const entry of entries) if (entry.categoryId && !categories.has(entry.categoryId)) {
    const category = from.categories.find((item) => item.id === entry.categoryId)!;
    const existing = to.categories.find((item) => nameKey(item.kind, item.name) === nameKey(category.kind, category.name));
    const id = existing?.id ?? (to.categories.some((item) => item.id === category.id) ? randomUUID() : category.id);
    if (!existing) to.categories.push({ ...category, id });
    categories.set(category.id, id);
  }
  const authors: Record<string, string> = Object.assign(Object.create(null), target?.entryAuthors);
  for (const entry of entries) {
    const id = to.entries.some((item) => item.id === entry.id) ? randomUUID() : entry.id;
    to.entries.push({ ...entry, id, accountId: accounts.get(entry.accountId)!, ...(entry.toId ? { toId: accounts.get(entry.toId)! } : {}), ...(entry.categoryId ? { categoryId: categories.get(entry.categoryId)! } : {}) });
    authors[id] = source.entryAuthors?.[entry.id] ?? owner;
  }
  from.accounts = from.accounts.filter((item) => !selected.has(item.id));
  from.entries = from.entries.filter((item) => !selected.has(item.accountId));
  if (!from.accounts.length) from.accounts = initialState().accounts;
  const destination = { ...snapshot(to, target, owner), entryAuthors: authors };
  const remaining = snapshot(from, source, owner);
  return { source: remaining, destination };
}
