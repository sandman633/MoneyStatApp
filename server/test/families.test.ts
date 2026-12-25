import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LocalFinancialStore } from "../src/financial-store.js";
import { balance, initialState, validate, type State } from "../src/financialModel.js";
import type { Snapshot } from "../src/syncModel.js";
import type { AuthUser } from "../src/auth-store.js";
import { emptyFamilyBook, executeFamily } from "../src/familyModel.js";

const user = (id: string): AuthUser => ({ id, email: `${id}@example.com`, displayName: id, emailVerified: true });
const owner = user("owner"), member = user("member"), stranger = user("stranger");
const record = (state: State, id: string) => ({ id, kind: "income" as const, amount: 10000, accountId: state.accounts[0]!.id, categoryId: state.categories.find((item) => item.kind === "income")!.id, date: "2026-11-07", note: "" });

test("families: ownership, separate memberships, invitations and authoritative entry permissions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-family-test-"));
  const file = join(directory, "finances.json");
  try {
    let store = await LocalFinancialStore.open(file);
    const family = (await store.family(owner, { action: "create", body: { name: "Семья" } })).family as { id: string };
    const id = family.id;
    await assert.rejects(store.family(owner, { action: "create", body: { name: "Вторая" } }), /уже есть/);
    await assert.rejects(store.family(stranger, { action: "read", familyId: id }), /Доступ/);
    const invite = await store.family(owner, { action: "invite", familyId: id });
    await store.family(member, { action: "create", body: { name: "Своя семья участника" } });
    await store.family(member, { action: "accept-invite", body: { token: invite.token } });
    await store.family(member, { action: "accept-invite", body: { token: invite.token } });
    assert.equal(((await store.family(member, { action: "list" })).families as unknown[]).length, 2);
    await assert.rejects(store.family(stranger, { action: "accept-invite", body: { token: invite.token } }), /использовано/);
    await assert.rejects(store.family(member, { action: "invite", familyId: id }), /Доступ/);
    let snapshot = (await store.family(owner, { action: "read", familyId: id })).snapshot as Snapshot;
    const ownerState = structuredClone(snapshot.state); ownerState.entries.push(record(ownerState, "owner-entry"));
    snapshot = (await store.family(owner, { action: "write", familyId: id, body: { revision: snapshot.revision, state: ownerState } })).snapshot as Snapshot;
    const schedule = [{ ...record(snapshot.state, "scheduled"), currency: "RUB", day: 15, nextMonth: "2027-01", paused: false }];
    snapshot = (await store.family(owner, { action: "write", familyId: id, body: {
      revision: snapshot.revision, state: ownerState, monthlyRules: schedule,
    } })).snapshot as Snapshot;
    const visible = (await store.family(member, { action: "read", familyId: id })).snapshot as Snapshot;
    assert.equal(visible.state.monthlyRules, undefined);
    await assert.rejects(store.family(member, { action: "write", familyId: id, body: {
      revision: visible.revision, state: visible.state, monthlyRules: [],
    } }), /Доступ/);
    const forged = structuredClone(snapshot.state); forged.accounts[0]!.name = "Взлом";
    await assert.rejects(store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: forged } }), /Доступ/);
    const edited = structuredClone(snapshot.state); edited.entries[0]!.amount = 999;
    await assert.rejects(store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: edited } }), /Доступ/);
    const own = structuredClone(snapshot.state); own.entries.push({ ...record(own, "member-entry"), authorId: owner.id } as any);
    snapshot = (await store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: own, entryAuthors: { "member-entry": owner.id } } })).snapshot as Snapshot;
    assert.equal(snapshot.entryAuthors?.["member-entry"], member.id);
    assert.deepEqual(((await store.family(owner, { action: "read", familyId: id })).snapshot as Snapshot).state.monthlyRules, schedule);
    const ownChanged = structuredClone(snapshot.state); ownChanged.entries.find((item) => item.id === "member-entry")!.amount = 500;
    snapshot = (await store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: ownChanged } })).snapshot as Snapshot;
    const newCategory = structuredClone(snapshot.state); newCategory.categories.push({ id: randomUUID(), name: "Новая", kind: "income", icon: "other", color: "#abcdef" });
    snapshot = (await store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: newCategory } })).snapshot as Snapshot;
    const rename = structuredClone(snapshot.state); rename.categories[0]!.name = "Чужая правка";
    await assert.rejects(store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: rename } }), /Доступ/);
    await assert.rejects(store.family(owner, { action: "leave", familyId: id }), /Глава не может/);
    const target = (await store.family(stranger, { action: "create", body: { name: "Чужая семья" } })).family as { id: string };
    const secondInvite = await store.family(stranger, { action: "invite", familyId: target.id });
    await assert.rejects(store.family(member, { action: "accept-invite", body: { token: secondInvite.token } }), /одной чужой/);
    const revocable = await store.family(owner, { action: "invite", familyId: id });
    await store.family(owner, { action: "revoke-invite", familyId: id, body: { inviteId: revocable.inviteId } });
    await assert.rejects(store.family(stranger, { action: "accept-invite", body: { token: revocable.token } }), /отозвано/);
    await store.family(owner, { action: "remove-member", familyId: id, body: { userId: member.id } });
    await assert.rejects(store.family(member, { action: "read", familyId: id }), /Доступ/);
    await assert.rejects(store.family(member, { action: "write", familyId: id, body: { revision: snapshot.revision, state: ownChanged } }), /Доступ/);
    await assert.rejects(store.family(member, { action: "accept-invite", body: { token: invite.token } }), /использовано/);
    store = await LocalFinancialStore.open(file);
    const persisted = (await store.family(owner, { action: "read", familyId: id })).snapshot as Snapshot;
    assert.equal(persisted.entryAuthors?.["member-entry"], member.id);
    assert.equal(persisted.state.entries.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("account moves preserve transfer components, authors and money; deleting family returns accounts atomically", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-family-move-"));
  try {
    const store = await LocalFinancialStore.open(join(directory, "finances.json"));
    const state = initialState(); state.accounts[0]!.opening = 20000;
    state.accounts.push({ id: randomUUID(), name: "Наличные", currency: "RUB", opening: -100 });
    state.entries.push({ id: randomUUID(), kind: "transfer", amount: 3000, received: 3000, accountId: state.accounts[0]!.id, toId: state.accounts[1]!.id, date: "2026-11-07", note: "Связанные счета" });
    state.entries.push(record(state, randomUUID()));
    const total = state.accounts.reduce((sum, item) => sum + balance(state, item), 0);
    await store.write(owner.id, 0, state);
    const family = (await store.family(owner, { action: "create", body: { name: "Семья" } })).family as { id: string };
    const command = { familyId: family.id, body: { accountId: state.accounts[0]!.id, direction: "to-family" } };
    const preview = await store.family(owner, { ...command, action: "transfer-preview" });
    assert.equal((preview.accounts as unknown[]).length, 2);
    const body = { ...command.body, sourceRevision: preview.sourceRevision, targetRevision: preview.targetRevision, requestId: randomUUID() };
    await assert.rejects(store.family(member, { familyId: family.id, action: "transfer", body }), /Доступ/);
    await assert.rejects(store.family(owner, { familyId: family.id, action: "transfer", body: { ...body, sourceRevision: 0 } }), /Данные изменились/);
    assert.equal((await store.read(owner.id))!.state.entries.length, state.entries.length);
    await store.family(owner, { familyId: family.id, action: "transfer", body });
    await store.family(owner, { familyId: family.id, action: "transfer", body }); // Retry does not duplicate records.
    let snapshot = (await store.family(owner, { action: "read", familyId: family.id })).snapshot as Snapshot;
    validate(snapshot.state);
    assert.equal(snapshot.state.entries.length, state.entries.length);
    assert.equal(snapshot.state.accounts.reduce((sum, item) => sum + balance(snapshot.state, item), 0), total);
    const personal = (await store.read(owner.id))!;
    assert.equal(personal.state.entries.length, 0);
    assert.equal(personal.state.accounts.length, 1);
    const back = await store.family(owner, { action: "transfer-preview", familyId: family.id, body: { accountId: state.accounts[0]!.id, direction: "to-personal" } });
    await store.family(owner, { action: "transfer", familyId: family.id, body: { accountId: state.accounts[0]!.id, direction: "to-personal", sourceRevision: back.sourceRevision, targetRevision: back.targetRevision, requestId: randomUUID() } });
    assert.equal((await store.read(owner.id))!.state.entries.length, 2);
    const deletion = await store.family(owner, { action: "delete-preview", familyId: family.id });
    await store.family(owner, { action: "delete", familyId: family.id, body: { ...deletion, requestId: randomUUID() } });
    assert.equal(((await store.family(owner, { action: "list" })).families as unknown[]).length, 0);
    assert.equal((await store.read(owner.id))!.state.entries.length, 2);
    validate((await store.read(owner.id))!.state);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("expired invitations cannot add memberships", () => {
  const book = emptyFamilyBook();
  const family = executeFamily(book, owner, { action: "create", body: { name: "Семья" } }, null, 100).body.family as { id: string };
  const invite = executeFamily(book, owner, { action: "invite", familyId: family.id }, null, 100).body;
  assert.throws(() => executeFamily(book, member, { action: "accept-invite", body: { token: invite.token } }, null, 8 * 86400000), /истекло/);
  assert.equal(book.members.length, 1);
});

test("periodic schedule compatibility protects the family owner but leaves member ledger access intact", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-family-cadence-"));
  try {
    const store = await LocalFinancialStore.open(join(directory, "finances.json"));
    const familyId = ((await store.family(owner, { action: "create", body: { name: "Семья" } })).family as { id: string }).id;
    const invite = await store.family(owner, { action: "invite", familyId });
    await store.family(member, { action: "accept-invite", body: { token: invite.token } });
    const base = (await store.family(owner, { action: "read", familyId })).snapshot as Snapshot;
    const rule = { ...record(base.state, "annual-income"), currency: "RUB", day: 15,
      nextMonth: "2027-01", intervalMonths: 12, paused: false };
    const body = { revision: base.revision, state: base.state, monthlyRules: [rule] };
    await assert.rejects(store.family(owner, { action: "write", familyId, body, supportsIntervals: false }), /Обновите приложение/);
    const saved = (await store.family(owner, { action: "write", familyId, body, supportsIntervals: true })).snapshot as Snapshot;
    await assert.rejects(store.family(owner, { action: "read", familyId, supportsIntervals: false }), /Обновите приложение/);
    await assert.rejects(store.family(owner, { action: "write", familyId, body: { ...body, revision: saved.revision, monthlyRules: [] }, supportsIntervals: false }), /Обновите приложение/);
    const visible = (await store.family(member, { action: "read", familyId, supportsIntervals: false })).snapshot as Snapshot;
    assert.equal(visible.state.monthlyRules, undefined);
    const state = structuredClone(visible.state);
    state.entries.push(record(state, "member-operation"));
    await store.family(member, { action: "write", familyId, supportsIntervals: false, body: { revision: visible.revision, state } });
    const ownerSnapshot = (await store.family(owner, { action: "read", familyId, supportsIntervals: true })).snapshot as Snapshot;
    assert.deepEqual(ownerSnapshot.state.monthlyRules, [rule]);
    assert.equal(ownerSnapshot.state.entries.length, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
