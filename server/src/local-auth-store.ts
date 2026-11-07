import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AuthStore, AuthUser, LoginUser, TokenPurpose } from "./auth-store.js";
import { sha256 } from "./security.js";
import { sessionLifetimeSeconds } from "./sessionPolicy.js";

interface LocalData {
  version: 1;
  users: LoginUser[];
  sessions: { hash: string; userId: string; expires: number }[];
  tokens: { hash: string; userId: string; purpose: TokenPurpose; expires: number; created: number }[];
}
const digest = (token: string) => sha256(token).toString("hex");

/** Single-process development adapter. The VPS uses PostgresAuthStore with the same API. */
export class LocalAuthStore implements AuthStore {
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(private readonly file: string, private data: LocalData, private readonly now: () => number) {}

  static async open(file: string, now = Date.now): Promise<LocalAuthStore> {
    if (process.env.NODE_ENV === "production") throw Error("Local account storage is forbidden in production");
    let data: LocalData = { version: 1, users: [], sessions: [], tokens: [] };
    try {
      data = JSON.parse(await readFile(file, "utf8"));
      if (data.version !== 1 || !Array.isArray(data.users) || !Array.isArray(data.sessions) || !Array.isArray(data.tokens)) throw Error("Invalid local account database");
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    return new LocalAuthStore(file, data, now);
  }

  private run<T>(mutate: boolean, action: (data: LocalData) => T): Promise<T> {
    const operation = this.queue.then(async () => {
      const next = structuredClone(this.data);
      const result = action(next);
      if (mutate) {
        await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
        const temporary = `${this.file}.tmp`;
        await writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
        await rename(temporary, this.file);
        this.data = next;
      }
      return structuredClone(result);
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }
  async register(email: string, passwordHash: string, displayName: string): Promise<AuthUser | null> {
    return this.run(true, (data) => {
      if (data.users.some((user) => user.email === email)) return null;
      const user = { id: randomUUID(), email, passwordHash, displayName, emailVerified: false };
      data.users.push(user); return user;
    });
  }
  async find(email: string) { return this.run(false, (data) => data.users.find((user) => user.email === email) ?? null); }
  async session(token: string) {
    return this.run(true, (data) => {
      const session = data.sessions.find((item) => item.hash === digest(token) && item.expires > this.now());
      if (session) session.expires = this.now() + sessionLifetimeSeconds * 1000;
      return data.users.find((user) => user.id === session?.userId) ?? null;
    });
  }
  async login(userId: string, passwordHash: string, token: string) {
    return this.run(true, (data) => {
      if (!data.users.some((user) => user.id === userId && user.passwordHash === passwordHash)) return false;
      data.sessions = data.sessions.filter((session) => session.expires > this.now());
      data.sessions.push({ hash: digest(token), userId, expires: this.now() + sessionLifetimeSeconds * 1000 });
      return true;
    });
  }
  async logout(token: string) { await this.run(true, (data) => { data.sessions = data.sessions.filter((item) => item.hash !== digest(token)); }); }
  async issue(userId: string, purpose: TokenPurpose, token: string) {
    return this.run(true, (data) => {
      const user = data.users.find((user) => user.id === userId);
      if (!user || (purpose === "verify" && user.emailVerified)) return false;
      if (data.tokens.some((item) => item.userId === userId && item.purpose === purpose && item.created > this.now() - 60000)) return false;
      data.tokens = data.tokens.filter((item) => item.expires > this.now() && !(item.userId === userId && item.purpose === purpose));
      data.tokens.push({ hash: digest(token), userId, purpose, created: this.now(), expires: this.now() + (purpose === "verify" ? 86400000 : 1800000) });
      return true;
    });
  }
  async consume(token: string, purpose: TokenPurpose, passwordHash?: string) {
    return this.run(true, (data) => {
      const found = data.tokens.find((item) => item.hash === digest(token) && item.purpose === purpose && item.expires > this.now());
      if (!found) return false;
      const user = data.users.find((user) => user.id === found.userId);
      if (!user) return false;
      data.tokens = data.tokens.filter((item) => item !== found);
      if (purpose === "verify") user.emailVerified = true;
      else {
        if (!passwordHash) throw Error("Reset requires password hash");
        user.passwordHash = passwordHash;
        data.sessions = data.sessions.filter((session) => session.userId !== user.id);
        data.tokens = data.tokens.filter((item) => item.userId !== user.id);
      }
      return true;
    });
  }
}
