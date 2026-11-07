import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { sha256 } from "./security.js";
import { sessionLifetimeSeconds } from "./sessionPolicy.js";

export interface AuthUser { id: string; email: string; displayName: string; emailVerified: boolean }
export interface LoginUser extends AuthUser { passwordHash: string }
export type TokenPurpose = "verify" | "reset";
export interface AuthStore {
  register(email: string, passwordHash: string, name: string): Promise<AuthUser | null>;
  find(email: string): Promise<LoginUser | null>;
  session(token: string): Promise<AuthUser | null>;
  login(userId: string, passwordHash: string, token: string): Promise<boolean>;
  logout(token: string): Promise<void>;
  issue(userId: string, purpose: TokenPurpose, token: string): Promise<boolean>;
  consume(token: string, purpose: TokenPurpose, passwordHash?: string): Promise<boolean>;
}

const columns = `id, email, display_name AS "displayName", (email_verified_at IS NOT NULL) AS "emailVerified"`;

export class PostgresAuthStore implements AuthStore {
  constructor(private readonly pool: Pool) {}
  async register(email: string, hash: string, name: string): Promise<AuthUser | null> {
    const result = await this.pool.query<AuthUser>(
      `INSERT INTO app_users(id, email, password_hash, display_name) VALUES ($1,$2,$3,$4)
       ON CONFLICT (email) DO NOTHING RETURNING ${columns}`, [randomUUID(), email, hash, name]);
    return result.rows[0] ?? null;
  }
  async find(email: string): Promise<LoginUser | null> {
    const result = await this.pool.query<LoginUser>(`SELECT ${columns}, password_hash AS "passwordHash" FROM app_users WHERE email=$1`, [email]);
    return result.rows[0] ?? null;
  }
  async session(token: string): Promise<AuthUser | null> {
    const result = await this.pool.query<AuthUser>(`WITH renewed AS (
      UPDATE auth_sessions SET expires_at=now()+$2*interval '1 second'
      WHERE token_hash=$1 AND expires_at>now() RETURNING user_id
    ) SELECT ${columns} FROM app_users WHERE id=(SELECT user_id FROM renewed)`, [sha256(token), sessionLifetimeSeconds]);
    return result.rows[0] ?? null;
  }
  private async transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await action(client);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async login(userId: string, hash: string, token: string): Promise<boolean> {
    return this.transaction(async (client) => {
      // Serialize with password reset; never create a session using a stale verified hash.
      const found = await client.query("SELECT id FROM app_users WHERE id=$1 AND password_hash=$2 FOR UPDATE", [userId, hash]);
      if (!found.rowCount) return false;
      await client.query("DELETE FROM auth_sessions WHERE user_id=$1 AND expires_at<=now()", [userId]);
      await client.query("INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+$3*interval '1 second')", [sha256(token), userId, sessionLifetimeSeconds]);
      return true;
    });
  }
  async logout(token: string): Promise<void> {
    await this.pool.query("DELETE FROM auth_sessions WHERE token_hash=$1", [sha256(token)]);
  }
  async issue(userId: string, purpose: TokenPurpose, token: string): Promise<boolean> {
    return this.transaction(async (client) => {
      const user = await client.query("SELECT email_verified_at FROM app_users WHERE id=$1 FOR UPDATE", [userId]);
      if (!user.rowCount || (purpose === "verify" && user.rows[0].email_verified_at)) return false;
      const recent = await client.query("SELECT 1 FROM auth_email_tokens WHERE user_id=$1 AND purpose=$2 AND created_at>now()-interval '1 minute'", [userId, purpose]);
      if (recent.rowCount) return false;
      await client.query("DELETE FROM auth_email_tokens WHERE user_id=$1 AND purpose=$2", [userId, purpose]);
      await client.query(`INSERT INTO auth_email_tokens(token_hash,user_id,purpose,expires_at)
        VALUES ($1,$2,$3,now()+$4*interval '1 second')`, [sha256(token), userId, purpose, purpose === "verify" ? 86400 : 1800]);
      return true;
    });
  }
  async consume(token: string, purpose: TokenPurpose, passwordHash?: string): Promise<boolean> {
    return this.transaction(async (client) => {
      const found = await client.query<{ user_id: string }>("SELECT user_id FROM auth_email_tokens WHERE token_hash=$1 AND purpose=$2", [sha256(token), purpose]);
      const userId = found.rows[0]?.user_id;
      if (!userId) return false;
      await client.query("SELECT id FROM app_users WHERE id=$1 FOR UPDATE", [userId]);
      const consumed = await client.query("DELETE FROM auth_email_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>now() RETURNING user_id", [sha256(token), purpose]);
      if (!consumed.rowCount) return false;
      if (purpose === "verify") {
        await client.query("UPDATE app_users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=$1", [userId]);
      } else {
        if (!passwordHash) throw new Error("Reset requires password hash");
        await client.query("UPDATE app_users SET password_hash=$2 WHERE id=$1", [userId, passwordHash]);
        await client.query("DELETE FROM auth_sessions WHERE user_id=$1", [userId]);
        // Reset does not implicitly verify the email or sign the user in.
        await client.query("DELETE FROM auth_email_tokens WHERE user_id=$1", [userId]);
      }
      return true;
    });
  }
}
