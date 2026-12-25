import { hasExtendedIntervals, type MonthlyRule } from "./monthlyRules.js";
import { AuthError } from "./auth-security.js";

export function requireIntervalSupport(rules: MonthlyRule[] | undefined, supported: boolean) {
  if (!supported && hasExtendedIntervals(rules))
    throw new AuthError(426, "Обновите приложение MoneyStat для синхронизации периодических платежей. Локальные данные сохранены.");
}
