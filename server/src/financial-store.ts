import type { Pool } from "pg";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { withRules, type SyncState as State } from "./monthlyRules.js";
import { same, type Snapshot } from "./syncModel.js";
import type { AuthUser } from "./auth-store.js";
import { emptyFamilyBook, executeFamily, type FamilyBook, type FamilyCommand } from "./familyModel.js";
import { AuthError } from "./auth-security.js";
import { requireIntervalSupport } from "./scheduleCompatibility.js";

export interface WriteResult { conflict: boolean; snapshot: Snapshot | null }
export interface FinancialStore {
  read(userId: string): Promise<Snapshot | null>;
  write(userId: string, revision: number, state: State, supportsIntervals?: boolean): Promise<WriteResult>;
  family(user: AuthUser, command: FamilyCommand): Promise<Record<string, unknown>>;
}
function authorsFor(state: State, previous: Snapshot | null, userId: string) {
  const authors: Record<string, string> = Object.assign(Object.create(null), previous?.entryAuthors);
  for (const entry of state.entries) authors[entry.id] ??= userId;
  return authors;
}
interface FinancialRow { revision: string; state: State; updated_at: Date; entry_authors: Record<string, string> }
const fromRow = (row: FinancialRow | undefined): Snapshot | null => row ? ({ revision: Number(row.revision), state: row.state, updatedAt: row.updated_at.toISOString(), entryAuthors: row.entry_authors }) : null;
export class PostgresFinancialStore implements FinancialStore {
  constructor(private readonly pool: Pool) {}
  async read(userId: string): Promise<Snapshot | null> {
    const result = await this.pool.query<FinancialRow>("SELECT revision,state,updated_at,entry_authors FROM financial_states WHERE user_id=$1", [userId]);
    return fromRow(result.rows[0]);
  }
  async write(userId: string, revision: number, state: State, supportsIntervals = true): Promise<WriteResult> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM app_users WHERE id=$1 FOR UPDATE", [userId]);
      const row = await client.query<FinancialRow>("SELECT revision,state,updated_at,entry_authors FROM financial_states WHERE user_id=$1", [userId]);
      const current = fromRow(row.rows[0]);
      requireIntervalSupport(current?.state.monthlyRules, supportsIntervals);
      requireIntervalSupport(state.monthlyRules, supportsIntervals);
      state = withRules(state, state.monthlyRules ?? current?.state.monthlyRules);
      if (current && same(current.state, state)) { await client.query("COMMIT"); return { conflict: false, snapshot: current }; }
      if ((current?.revision ?? 0) !== revision) { await client.query("COMMIT"); return { conflict: true, snapshot: current }; }
      const entryAuthors = authorsFor(state, current, userId);
      const result = await client.query<{ revision: string; updated_at: Date }>(`INSERT INTO financial_states(user_id,revision,state,entry_authors) VALUES ($1,1,$2,$3)
        ON CONFLICT(user_id) DO UPDATE SET revision=financial_states.revision+1,state=EXCLUDED.state,entry_authors=EXCLUDED.entry_authors,updated_at=now() RETURNING revision,updated_at`, [userId, JSON.stringify(state), JSON.stringify(entryAuthors)]);
      await client.query("COMMIT");
      return { conflict: false, snapshot: { revision: Number(result.rows[0]!.revision), state, updatedAt: result.rows[0]!.updated_at.toISOString(), entryAuthors } };
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }
  async family(user: AuthUser, command: FamilyCommand): Promise<Record<string, unknown>> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actor = await client.query("SELECT id FROM app_users WHERE id=$1 FOR UPDATE", [user.id]);
      if (!actor.rowCount) throw new AuthError(401, "Аккаунт больше недоступен.");
      await client.query("INSERT INTO family_registry(singleton,data) VALUES (true,$1) ON CONFLICT DO NOTHING", [JSON.stringify(emptyFamilyBook())]);
      const registry = await client.query<{ data: FamilyBook }>("SELECT data FROM family_registry WHERE singleton=true FOR UPDATE");
      const book = registry.rows[0]!.data;
      const row = await client.query<FinancialRow>("SELECT revision,state,updated_at,entry_authors FROM financial_states WHERE user_id=$1", [user.id]);
      const personal = fromRow(row.rows[0]);
      const result = executeFamily(book, user, command, personal);
      if (result.personal && result.personal !== personal) await client.query(`INSERT INTO financial_states(user_id,revision,state,entry_authors,updated_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT(user_id) DO UPDATE SET revision=EXCLUDED.revision,state=EXCLUDED.state,entry_authors=EXCLUDED.entry_authors,updated_at=EXCLUDED.updated_at`,
      [user.id, result.personal.revision, JSON.stringify(result.personal.state), JSON.stringify(result.personal.entryAuthors ?? {}), result.personal.updatedAt]);
      await client.query("UPDATE family_registry SET data=$1 WHERE singleton=true", [JSON.stringify(book)]);
      await client.query("COMMIT"); return result.body;
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }
}

export class LocalFinancialStore implements FinancialStore {
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(private readonly file: string, private rows: Record<string, Snapshot>, private book: FamilyBook) {}
  static async open(file: string): Promise<LocalFinancialStore> {
    if (process.env.NODE_ENV === "production") throw Error("Local financial storage is development-only");
    let rows: Record<string, Snapshot> = {}, book = emptyFamilyBook();
    try {
      const saved = JSON.parse(await readFile(file, "utf8"));
      if (saved.format === "families-v1") { rows = saved.personal; book = saved.book; }
      else rows = saved;
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    return new LocalFinancialStore(file, rows, book);
  }
  async read(userId: string) { await this.queue; return structuredClone(this.rows[userId] ?? null); }
  async write(userId: string, revision: number, state: State, supportsIntervals = true): Promise<WriteResult> {
    const operation = this.queue.then(async () => {
      const current = this.rows[userId] ?? null;
      requireIntervalSupport(current?.state.monthlyRules, supportsIntervals);
      requireIntervalSupport(state.monthlyRules, supportsIntervals);
      state = withRules(state, state.monthlyRules ?? current?.state.monthlyRules);
      if (current && same(current.state, state)) return { conflict: false, snapshot: structuredClone(current) };
      if ((current?.revision ?? 0) !== revision) return { conflict: true, snapshot: structuredClone(current) };
      const snapshot = { revision: revision + 1, state: structuredClone(state), updatedAt: new Date().toISOString(), entryAuthors: authorsFor(state, current, userId) };
      const next = { ...this.rows, [userId]: snapshot };
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      await writeFile(`${this.file}.tmp`, JSON.stringify({ format: "families-v1", personal: next, book: this.book }), { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
      this.rows = next;
      return { conflict: false, snapshot: structuredClone(snapshot) };
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }
  async family(user: AuthUser, command: FamilyCommand): Promise<Record<string, unknown>> {
    const operation = this.queue.then(async () => {
      const book = structuredClone(this.book), rows = structuredClone(this.rows);
      const result = executeFamily(book, user, command, rows[user.id] ?? null);
      if (result.personal) rows[user.id] = result.personal;
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      await writeFile(`${this.file}.tmp`, JSON.stringify({ format: "families-v1", personal: rows, book }), { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
      this.rows = rows; this.book = book;
      return structuredClone(result.body);
    });
    this.queue = operation.catch(() => undefined); return operation;
  }
}
