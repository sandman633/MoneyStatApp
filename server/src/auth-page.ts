import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";

export function authPage(res: ServerResponse, purpose: "verify" | "reset"): void {
  const nonce = randomBytes(18).toString("base64");
  const reset = purpose === "reset";
  const title = reset ? "Новый пароль MoneyStat" : "Подтверждение почты MoneyStat";
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><body><main><h1>${title}</h1>
<p>Нажмите кнопку, чтобы подтвердить действие. Не передавайте ссылку другим людям.</p>
<form id="form">${reset ? '<label>Новый пароль (15–128 символов) <input id="password" type="password" autocomplete="new-password" minlength="15" maxlength="128" required></label><br><label>Повторите пароль <input id="confirm" type="password" autocomplete="new-password" required></label>' : ""}
<button id="submit" type="submit">${reset ? "Изменить пароль" : "Подтвердить почту"}</button></form>
<p id="result" role="status"></p><noscript>Для подтверждения действия включите JavaScript.</noscript></main>
<script nonce="${nonce}">
const token = new URLSearchParams(location.hash.slice(1)).get('token');
history.replaceState(null, '', location.pathname);
const form = document.getElementById('form');
const result = document.getElementById('result');
if (!token) { form.hidden = true; result.textContent = 'Ссылка недействительна. Запросите новое письмо.'; }
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = document.getElementById('submit');
  const password = document.getElementById('password');
  const confirm = document.getElementById('confirm');
  if (password && password.value !== confirm.value) { result.textContent = 'Пароли не совпадают.'; return; }
  button.disabled = true;
  try {
    const response = await fetch('/v1/auth/${reset ? "reset-password" : "verify-email"}', {
      method: 'POST', headers: {'content-type':'application/json'},
      body: JSON.stringify({token, ...(password ? {password:password.value} : {})})
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Не удалось подтвердить действие.');
    form.hidden = true;
    result.textContent = '${reset ? "Пароль изменён. Вернитесь в приложение и войдите заново." : "Почта подтверждена. Вернитесь в приложение."}';
  } catch (error) { result.textContent = error instanceof Error ? error.message : 'Ошибка соединения.'; }
  finally { button.disabled = false; }
});
</script></body></html>`;
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff", "x-frame-options": "DENY",
    "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  });
  res.end(html);
}
