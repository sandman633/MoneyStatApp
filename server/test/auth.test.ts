import assert from "node:assert/strict";
import test from "node:test";
import { AuthService } from "../src/auth.js";
import { AuthError, hashPassword, normalizeEmail, validatePassword, verifyPassword } from "../src/auth-security.js";
import { loadAuthConfig, type AuthMail } from "../src/auth-mail.js";
import type { AuthStore, AuthUser, LoginUser, TokenPurpose } from "../src/auth-store.js";

// Service contract test double. SQL concurrency/expiry require the PostgreSQL integration suite.
class MemoryStore implements AuthStore {
  users = new Map<string, LoginUser>();
  sessions = new Map<string, string>();
  tokens = new Map<string, { userId: string; purpose: TokenPurpose }>();
  async register(email: string, passwordHash: string, displayName: string): Promise<AuthUser | null> {
    if (this.users.has(email)) return null;
    const user = { id: String(this.users.size + 1), email, displayName, passwordHash, emailVerified: false };
    this.users.set(email, user); return user;
  }
  async find(email: string) { return this.users.get(email) ?? null; }
  async session(token: string) { return [...this.users.values()].find((user) => user.id === this.sessions.get(token)) ?? null; }
  async login(id: string, hash: string, token: string) {
    if (![...this.users.values()].some((user) => user.id === id && user.passwordHash === hash)) return false;
    this.sessions.set(token, id); return true;
  }
  async logout(token: string) { this.sessions.delete(token); }
  async issue(userId: string, purpose: TokenPurpose, token: string) { this.tokens.set(token, { userId, purpose }); return true; }
  async consume(token: string, purpose: TokenPurpose, hash?: string) {
    const found = this.tokens.get(token);
    if (!found || found.purpose !== purpose) return false;
    const user = [...this.users.values()].find((value) => value.id === found.userId)!;
    this.tokens.delete(token);
    if (purpose === "verify") user.emailVerified = true;
    else {
      user.passwordHash = hash!;
      for (const [key, id] of this.sessions) if (id === user.id) this.sessions.delete(key);
    }
    return true;
  }
}
const config = { publicUrl: "http://localhost:8080", mailMode: "directory" as const, mailFrom: "", brevoApiKey: "" };
const password = "correct horse battery staple";

test("email and password validation preserve passwords and reject malformed input", () => {
  assert.equal(normalizeEmail("  Tester@Example.com "), "tester@example.com");
  for (const email of [null, "a@b", "a\nb@example.com", "тест@example.com"]) assert.throws(() => normalizeEmail(email), AuthError);
  assert.equal(validatePassword(" пароль с пробелами "), " пароль с пробелами ");
  for (const value of [null, "short", "a".repeat(129)]) assert.throws(() => validatePassword(value), AuthError);
});

test("scrypt hashes are salted and reject wrong or unknown credentials", async () => {
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password + "!", first), false);
  assert.equal(await verifyPassword(password, null), false);
});

test("register, unverified login, confirmation, password reset and revocation", async () => {
  const store = new MemoryStore();
  const mails: AuthMail[] = [];
  const service = new AuthService(store, config, async (mail) => { mails.push(mail); });
  const register = await service.handle("POST", "/v1/auth/register", { email: "TEST@example.com", password, displayName: "Тест" });
  const duplicate = await service.handle("POST", "/v1/auth/register", { email: "test@example.com", password: password + "!", displayName: "Другой" });
  assert.deepEqual(register, duplicate);
  assert.equal(mails.length, 1);
  const login = await service.handle("POST", "/v1/auth/login", { email: "test@example.com", password });
  assert.equal((login.body.user as AuthUser).emailVerified, false);
  assert.equal("passwordHash" in (login.body.user as object), false);
  const authorization = `Bearer ${login.body.token}`;
  const verifyToken = new URLSearchParams(new URL(mails[0]!.link).hash.slice(1)).get("token");
  assert.equal(new URL(mails[0]!.link).search, "");
  await assert.rejects(service.handle("POST", "/v1/auth/reset-password", { token: verifyToken, password }), /недействительна/);
  await service.handle("POST", "/v1/auth/verify-email", { token: verifyToken });
  await assert.rejects(service.handle("POST", "/v1/auth/verify-email", { token: verifyToken }), /недействительна/);
  const me = await service.handle("GET", "/v1/auth/me", undefined, authorization);
  assert.equal((me.body.user as AuthUser).emailVerified, true);
  assert.equal(me.body.expiresIn, 30 * 86400);
  const known = await service.handle("POST", "/v1/auth/forgot-password", { email: "test@example.com" });
  const unknown = await service.handle("POST", "/v1/auth/forgot-password", { email: "missing@example.com" });
  assert.deepEqual(known, unknown);
  const resetToken = new URLSearchParams(new URL(mails[1]!.link).hash.slice(1)).get("token");
  await service.handle("POST", "/v1/auth/reset-password", { token: resetToken, password: password + " new" });
  await assert.rejects(service.handle("GET", "/v1/auth/me", undefined, authorization), /Войдите/);
  await assert.rejects(service.handle("POST", "/v1/auth/login", { email: "test@example.com", password }), /Неверный/);
  await assert.rejects(service.handle("POST", "/v1/auth/reset-password", { token: resetToken, password }), /недействительна/);
  const updated = await service.handle("POST", "/v1/auth/login", { email: "test@example.com", password: password + " new" });
  await service.handle("POST", "/v1/auth/logout", {}, `Bearer ${updated.body.token}`);
  await assert.rejects(service.handle("GET", "/v1/auth/me", undefined, `Bearer ${updated.body.token}`), /Войдите/);
});

test("auth configuration requires production HTTPS and a real mail transport", () => {
  assert.equal(loadAuthConfig({}), undefined);
  assert.deepEqual(loadAuthConfig({ AUTH_ENABLED: "true", AUTH_PUBLIC_URL: config.publicUrl, AUTH_MAIL_MODE: "directory" }), config);
  const prod = { AUTH_ENABLED: "true", NODE_ENV: "production", AUTH_PUBLIC_URL: "https://api.example.com", AUTH_MAIL_MODE: "brevo", MAIL_FROM: "noreply@example.com", BREVO_API_KEY: "test-key" };
  assert.equal(loadAuthConfig(prod)?.mailMode, "brevo");
  for (const override of [{ AUTH_PUBLIC_URL: "http://localhost" }, { AUTH_MAIL_MODE: "directory" }, { BREVO_API_KEY: "" }, { AUTH_PUBLIC_URL: "https://api.example.com/?evil=1" }]) {
    assert.throws(() => loadAuthConfig({ ...prod, ...override }));
  }
});

test("disabled mail accepts authenticated users without verifying addresses and can be re-enabled", async () => {
  const store = new MemoryStore();
  const disabled = loadAuthConfig({ AUTH_ENABLED: "true", NODE_ENV: "production", AUTH_PUBLIC_URL: "https://api.example.com", AUTH_MAIL_MODE: "disabled" })!;
  assert.equal(disabled.mailMode, "disabled");
  assert.equal(disabled.brevoApiKey, "");
  const mails: AuthMail[] = [];
  const service = new AuthService(store, disabled, async mail => { mails.push(mail); });
  const enabled = new AuthService(store, config, async mail => { mails.push(mail); });
  assert.deepEqual((await service.handle("GET", "/v1/auth/capabilities", undefined)).body, { emailEnabled: false });
  const data = { email: "unverified@example.com", password, displayName: "Тест" };
  const created = await service.handle("POST", "/v1/auth/register", data);
  assert.equal(created.body.emailEnabled, false);
  assert.deepEqual(created, await service.handle("POST", "/v1/auth/register", { ...data, password: password + " new" }));
  assert.equal(store.tokens.size, 0);
  assert.equal(mails.length, 0);
  const login = await service.handle("POST", "/v1/auth/login", data);
  const authorization = `Bearer ${login.body.token}`;
  assert.equal((login.body.user as AuthUser).emailVerified, false);
  assert.equal(login.body.emailEnabled, false);
  assert.equal((await service.financialUser(authorization)).emailVerified, false);
  await assert.rejects(service.financialUser(), { status: 401 });
  for (const path of ["forgot-password", "reset-password", "resend-verification", "verify-email"]) {
    await assert.rejects(service.handle("POST", `/v1/auth/${path}`, { email: data.email }, authorization), { status: 404 });
  }
  assert.equal(store.tokens.size, 0);
  assert.equal(mails.length, 0);
  assert.equal((await enabled.handle("GET", "/v1/auth/me", undefined, authorization)).body.emailEnabled, true);
  await assert.rejects(enabled.financialUser(authorization), { status: 403 });
  await enabled.handle("POST", "/v1/auth/resend-verification", {}, authorization);
  const token = new URLSearchParams(new URL(mails[0]!.link).hash.slice(1)).get("token");
  await assert.rejects(service.handle("POST", "/v1/auth/verify-email", { token }), { status: 404 });
  await enabled.handle("POST", "/v1/auth/verify-email", { token });
  assert.equal((await enabled.financialUser(authorization)).emailVerified, true);
});
