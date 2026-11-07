import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const options = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };
let active = 0;
export class AuthError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new AuthError(400, "Введите email.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(email)) {
    throw new AuthError(400, "Введите корректный email латинскими символами.");
  }
  return email;
}

export function validatePassword(value: unknown): string {
  if (typeof value !== "string" || [...value].length < 15 || [...value].length > 128 || Buffer.byteLength(value) > 512) {
    throw new AuthError(400, "Пароль должен содержать от 15 до 128 символов.");
  }
  return value;
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  // Bound expensive work; do not build an unbounded queue under concurrent login attempts.
  if (active >= 2) throw new AuthError(503, "Сервер занят. Повторите попытку позже.");
  active += 1;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, options, (error, key) => error ? reject(error) : resolve(key));
    });
  } finally { active -= 1; }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(validatePassword(password), salt);
  return `scrypt:16384:8:5:${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  const match = /^scrypt:16384:8:5:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(encoded ?? "");
  // Missing users perform the same KDF as existing users.
  const actual = await derive(password, Buffer.from(match?.[1] ?? "0".repeat(32), "hex"));
  return Boolean(match) && timingSafeEqual(actual, Buffer.from(match![2]!, "hex"));
}

export function validateToken(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new AuthError(400, "Ссылка недействительна или истекла.");
  return value;
}
