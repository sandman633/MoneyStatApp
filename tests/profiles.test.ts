import "fake-indexeddb/auto";
import { beforeEach, expect, it } from "vitest";
import { initialState } from "../src/model";
import { change, db, legacyPreview, load, profileStore, resolveLegacy, restore, selectProfile } from "../src/store";

beforeEach(async () => { await db.data.clear(); await db.meta.clear(); selectProfile("test:a"); });

it("изолирует профили, восстановление и запись, начатую до переключения", async () => {
  await load();
  const original = profileStore();
  const pending = change((state) => { state.accounts[0].name = "Личная карта А"; });
  selectProfile("test:b");
  await pending;
  expect((await load()).accounts[0].name).not.toBe("Личная карта А");
  const copy = initialState(); copy.accounts[0].name = "Личная карта Б";
  await restore(copy);
  await original.change((state) => { state.accounts[0].name = "Запоздалая запись А"; });
  expect((await load()).accounts[0].name).toBe("Личная карта Б");
  selectProfile("test:a");
  expect((await load()).accounts[0].name).toBe("Запоздалая запись А");
});

it("привязывает прежнюю базу только после подтверждения и не отдаёт её другому профилю", async () => {
  const legacy = initialState(); legacy.accounts[0].name = "Старая карта";
  await db.data.put({ key: "state", value: legacy });
  expect(await legacyPreview()).toEqual({ accounts: 1, entries: 0 });
  expect(await db.data.get("profile:test:a")).toBeUndefined();
  await resolveLegacy(true);
  expect((await load()).accounts[0].name).toBe("Старая карта");
  expect((await db.data.get("state"))?.value).toEqual(legacy);
  selectProfile("test:b");
  expect(await legacyPreview()).toBeNull();
  await expect(resolveLegacy(true)).rejects.toThrow();
  expect((await load()).accounts[0].name).not.toBe("Старая карта");
});

it("отмена привязки не переносит историю и не меняет State v1", async () => {
  const legacy = initialState();
  await db.data.put({ key: "state", value: legacy });
  await resolveLegacy(false);
  expect(await legacyPreview()).toBeNull();
  expect((await db.data.get("state"))?.value).toEqual(legacy);
  expect((await load()).version).toBe(1);
});
