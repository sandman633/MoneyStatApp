import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { TokenPurpose } from "./auth-store.js";

export interface AuthConfig {
  publicUrl: string;
  mailMode: "brevo" | "directory" | "disabled";
  mailFrom: string;
  brevoApiKey: string;
}
export interface AuthMail { to: string; purpose: TokenPurpose; link: string }
export type SendAuthMail = (mail: AuthMail) => Promise<void>;

export function loadAuthConfig(env = process.env): AuthConfig | undefined {
  if (env.AUTH_ENABLED !== "true") return undefined;
  const url = new URL(env.AUTH_PUBLIC_URL ?? "");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local && env.NODE_ENV !== "production")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw Error("AUTH_PUBLIC_URL must be an HTTPS origin (HTTP localhost is allowed in development)");
  }
  const mode = env.AUTH_MAIL_MODE;
  if (mode === "disabled") return { publicUrl: url.origin, mailMode: mode, mailFrom: "", brevoApiKey: "" };
  if (mode !== "brevo" && mode !== "directory") throw Error("AUTH_MAIL_MODE must be brevo, directory or disabled");
  if (mode === "directory" && env.NODE_ENV === "production") throw Error("Directory mail is forbidden in production");
  const mailFrom = env.MAIL_FROM?.trim() ?? "";
  const brevoApiKey = env.BREVO_API_KEY?.trim() ?? "";
  if (mode === "brevo" && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailFrom) || !brevoApiKey)) throw Error("Brevo requires MAIL_FROM and BREVO_API_KEY");
  return { publicUrl: url.origin, mailMode: mode, mailFrom, brevoApiKey };
}

export function createAuthMailer(config: AuthConfig): SendAuthMail {
  return async (mail) => {
    if (config.mailMode === "disabled") throw Error("Email delivery is disabled");
    const subject = mail.purpose === "verify" ? "Подтвердите почту MoneyStat" : "Восстановление пароля MoneyStat";
    const text = `${subject}\n\nОткройте ссылку и подтвердите действие:\n${mail.link}\n\nСсылка одноразовая и действует ${mail.purpose === "verify" ? "24 часа" : "30 минут"}. Если вы не запрашивали это письмо, проигнорируйте его.`;
    if (config.mailMode === "directory") {
      const directory = resolve(".mail-preview");
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(resolve(directory, `${randomUUID()}.json`), JSON.stringify({ to: mail.to, subject, text }, null, 2), { mode: 0o600, flag: "wx" });
      return;
    }
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { "api-key": config.brevoApiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { name: "MoneyStat", email: config.mailFrom }, to: [{ email: mail.to }], subject, textContent: text }),
    });
    if (!response.ok) { await response.body?.cancel(); throw Error("Mail provider rejected delivery"); }
    await response.body?.cancel();
  };
}
