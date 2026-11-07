import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LocalAuthStore } from "../src/local-auth-store.js";
import { randomToken } from "../src/security.js";

test("local adapter persists accounts, hashes secrets and enforces one-use, expiry and revocation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-auth-test-"));
  const file = join(directory, "accounts.json");
  let now = 100000;
  try {
    let store = await LocalAuthStore.open(file, () => now);
    const users = await Promise.all([store.register("a@example.com", "hash-a", "А"), store.register("a@example.com", "hash-b", "Б")]);
    const user = users[0]!;
    assert.ok(user); assert.equal(users[1], null);
    const session = randomToken();
    await store.login(user.id, "hash-a", session);
    const verify = randomToken();
    assert.equal(await store.issue(user.id, "verify", verify), true);
    assert.equal(await store.issue(user.id, "verify", randomToken()), false);
    assert.equal((await readFile(file, "utf8")).includes(session), false);
    assert.equal((await readFile(file, "utf8")).includes(verify), false);
    store = await LocalAuthStore.open(file, () => now);
    assert.equal((await store.session(session))?.id, user.id);
    assert.equal(await store.consume(verify, "reset", "new"), false);
    assert.equal(await store.consume(verify, "verify"), true);
    assert.equal(await store.consume(verify, "verify"), false);
    const reset = randomToken();
    await store.issue(user.id, "reset", reset);
    const resetResults = await Promise.all([store.consume(reset, "reset", "hash-new"), store.consume(reset, "reset", "hash-other")]);
    assert.deepEqual(resetResults, [true, false]);
    assert.equal(await store.session(session), null);
    assert.equal(await store.login(user.id, "hash-a", session), false);
    now += 60001;
    const expired = randomToken();
    await store.issue(user.id, "reset", expired);
    now += 1800001;
    assert.equal(await store.consume(expired, "reset", "hash-expired"), false);
    assert.equal((await store.find("a@example.com"))?.passwordHash, "hash-new");
    assert.equal((await store.find("a@example.com"))?.emailVerified, true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("regular activity renews the session, but 30 days of inactivity require login", async () => {
  const directory = await mkdtemp(join(tmpdir(), "moneystat-auth-renewal-"));
  const file = join(directory, "accounts.json");
  const day = 86400000;
  let now = 100000;
  try {
    let store = await LocalAuthStore.open(file, () => now);
    const user = (await store.register("renew@example.com", "test-hash", "Тест"))!;
    const token = randomToken();
    await store.login(user.id, "test-hash", token);
    now += 29 * day;
    assert.equal((await store.session(token))?.id, user.id);
    store = await LocalAuthStore.open(file, () => now);
    now += 29 * day; // 58 days since login; recent activity keeps it valid.
    assert.equal((await store.session(token))?.id, user.id);
    now += 30 * day;
    assert.equal(await store.session(token), null);
    assert.equal(await store.session(token), null); // Expired tokens cannot revive themselves.
    const fresh = randomToken();
    await store.login(user.id, "test-hash", fresh);
    await store.logout(fresh);
    assert.equal(await store.session(fresh), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
