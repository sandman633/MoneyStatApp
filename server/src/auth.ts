import { AuthError, hashPassword, normalizeEmail, validatePassword, validateToken, verifyPassword } from "./auth-security.js";
import type { AuthStore, AuthUser, TokenPurpose } from "./auth-store.js";
import type { AuthConfig, SendAuthMail } from "./auth-mail.js";
import { parseBearer, randomToken } from "./security.js";
import { sessionLifetimeSeconds } from "./sessionPolicy.js";

const registrationAccepted = { message: "Регистрация обработана. Попробуйте войти в аккаунт." };
const mailPaths = new Set(["/v1/auth/forgot-password", "/v1/auth/resend-verification", "/v1/auth/verify-email", "/v1/auth/reset-password"]);
const accepted = { message: "Если действие доступно для этого адреса, письмо будет отправлено. Проверьте почту или попробуйте войти." };
const publicUser = (user: AuthUser): AuthUser => ({ id: user.id, email: user.email, displayName: user.displayName, emailVerified: user.emailVerified });

export class AuthService {
  constructor(private readonly store: AuthStore, private readonly config: AuthConfig, private readonly sendMail: SendAuthMail) {}

  get emailEnabled(): boolean { return this.config.mailMode !== "disabled"; }

  async financialUser(authorization?: string): Promise<AuthUser> {
    const token = parseBearer(authorization);
    const user = token ? await this.store.session(token) : null;
    if (!user) throw new AuthError(401, "Для синхронизации войдите в аккаунт заново. Локальные записи сохранены.");
    if (this.emailEnabled && !user.emailVerified) throw new AuthError(403, "Подтвердите почту: изменения сохранены локально и будут отправлены после подтверждения.");
    return publicUser(user);
  }

  private async mail(user: AuthUser, purpose: TokenPurpose): Promise<void> {
    const token = randomToken();
    if (!await this.store.issue(user.id, purpose, token)) return;
    await this.sendMail({ to: user.email, purpose, link: `${this.config.publicUrl}/auth/${purpose}#token=${token}` });
  }

  async handle(method: string, path: string, body: unknown, authorization?: string): Promise<{ status: number; body: Record<string, unknown> }> {
    if (method === "GET" && path === "/v1/auth/capabilities") return { status: 200, body: { emailEnabled: this.emailEnabled } };
    if (!this.emailEnabled && mailPaths.has(path)) throw new AuthError(404, "Почтовые функции отключены.");
    const data = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
    if (method === "POST" && path === "/v1/auth/register") {
      const email = normalizeEmail(data.email);
      const password = validatePassword(data.password);
      const name = typeof data.displayName === "string" ? data.displayName.trim() : "";
      if (!name || [...name].length > 80) throw new AuthError(400, "Укажите имя длиной до 80 символов.");
      const user = await this.store.register(email, await hashPassword(password), name);
      if (user && this.emailEnabled) {
        try { await this.mail(user, "verify"); }
        catch { console.warn("Verification delivery failed; authenticated resend is available"); }
      }
      // Existing email returns the same response; registration never replaces credentials.
      return { status: 202, body: { ...(this.emailEnabled ? accepted : registrationAccepted), emailEnabled: this.emailEnabled } };
    }
    if (method === "POST" && path === "/v1/auth/login") {
      const email = normalizeEmail(data.email);
      const password = validatePassword(data.password);
      const user = await this.store.find(email);
      if (!await verifyPassword(password, user?.passwordHash ?? null) || !user) throw new AuthError(401, "Неверный email или пароль.");
      const token = randomToken();
      if (!await this.store.login(user.id, user.passwordHash, token)) throw new AuthError(401, "Повторите вход.");
      return { status: 200, body: { token, expiresIn: sessionLifetimeSeconds, user: publicUser(user), emailEnabled: this.emailEnabled } };
    }
    if (method === "POST" && path === "/v1/auth/forgot-password") {
      const user = await this.store.find(normalizeEmail(data.email));
      if (user) {
        try { await this.mail(user, "reset"); }
        catch { console.warn("Password reset delivery failed"); }
      }
      return { status: 202, body: accepted };
    }
    if (method === "POST" && (path === "/v1/auth/verify-email" || path === "/v1/auth/reset-password")) {
      const token = validateToken(data.token);
      const purpose = path.endsWith("verify-email") ? "verify" : "reset";
      const hash = purpose === "reset" ? await hashPassword(validatePassword(data.password)) : undefined;
      if (!await this.store.consume(token, purpose, hash)) throw new AuthError(400, "Ссылка недействительна или истекла.");
      return { status: 200, body: { ok: true } };
    }
    if ((method === "GET" && path === "/v1/auth/me") || (method === "POST" && ["/v1/auth/logout", "/v1/auth/resend-verification"].includes(path))) {
      const token = parseBearer(authorization);
      const user = token ? await this.store.session(token) : null;
      if (!user || !token) throw new AuthError(401, "Войдите в аккаунт.");
      if (path.endsWith("logout")) { await this.store.logout(token); return { status: 200, body: { ok: true } }; }
      if (path.endsWith("resend-verification")) {
        try { await this.mail(user, "verify"); }
        catch { throw new AuthError(503, "Не удалось отправить письмо. Повторите позже."); }
        return { status: 202, body: accepted };
      }
      return { status: 200, body: { user: publicUser(user), expiresIn: sessionLifetimeSeconds, emailEnabled: this.emailEnabled } };
    }
    throw new AuthError(404, "Маршрут не найден.");
  }
}
