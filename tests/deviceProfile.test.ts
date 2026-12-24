import "fake-indexeddb/auto";
import { expect, it } from "vitest";
import { initialState } from "../src/model";
import { combine, confirmTransfer, deviceKey, previewTransfer } from "../src/deviceProfile";
import { profileStore, storeForProfile } from "../src/store";
import { profileId } from "../src/authClient";

it("переносит связанные счета, перевод и категории, не меняет курсы аккаунта", () => {
  const target = initialState(), source = initialState();
  source.rates.USD = 75;
  source.accounts.push({ id: "usd", currency: "USD", name: "Доллары", opening: 0 });
  source.entries.push({ id: "move", kind: "transfer", accountId: source.accounts[0].id, toId: "usd", amount: 7500, received: 100, date: "2026-01-01", note: "" },
    { id: "spend", kind: "expense", accountId: "usd", amount: 50, categoryId: source.categories[0].id, date: "2026-01-02", note: "" });
  const result = combine(target, source);
  expect(result.entries[0]).toEqual(source.entries[0]);
  expect(result.entries[1].categoryId).toBe(target.categories[0].id);
  expect(result.rates.USD).toBe(target.rates.USD);
  expect(combine(result, source)).toEqual(result);
  expect(target.entries).toHaveLength(0);
  source.entries[0].amount++;
  expect(() => combine(result, source)).toThrow();
});

it("не переносит без проверки почты, в чужой профиль или по устаревшему подтверждению", async () => {
  const session = { server: "https://example.test", token: "test", expiresAt: 123,
    user: { id: "alice", email: "alice@example.test", displayName: "A", emailVerified: true } };
  const target = storeForProfile(profileId(session)), source = profileStore(undefined, deviceKey);
  const original = await target.load();
  await target.acceptSnapshot(original, { state: original, revision: 1, updatedAt: new Date().toISOString() });
  await source.load();
  await expect(previewTransfer({ ...session, user: { ...session.user, emailVerified: false } })).rejects.toThrow();
  const unverified = { ...session, emailEnabled: false, user: { ...session.user, emailVerified: false } };
  const preview = await previewTransfer(unverified);
  await expect(confirmTransfer({ ...unverified, emailEnabled: true }, preview)).rejects.toThrow();
  await expect(confirmTransfer({ ...session, user: { ...session.user, id: "bob" } }, preview)).rejects.toThrow();
  await source.change(s => { s.accounts[0].opening = 100; });
  await expect(confirmTransfer(session, preview)).rejects.toThrow();
  expect(await target.load()).toEqual(original);
  const fresh = await previewTransfer(session);
  const results = await Promise.allSettled([confirmTransfer(session, fresh), confirmTransfer(session, fresh)]);
  expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
  expect((await target.backups()).some(b => b.state.accounts.length === 1)).toBe(true);
  expect((await source.load()).accounts[0].opening).toBe(100);
});
