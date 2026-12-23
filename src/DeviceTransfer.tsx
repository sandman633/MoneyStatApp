import { useEffect, useState } from "react";
import { type AuthSession } from "./authClient";
import { db } from "./store";
import { confirmTransfer, deviceKey, previewTransfer, type Transfer } from "./deviceProfile";

export default function DeviceTransfer({ session }: { session: AuthSession }) {
  const [present, setPresent] = useState(false);
  const [preview, setPreview] = useState<Transfer>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void db.data.get(deviceKey).then(row => setPresent(!!row)).catch(() => setMessage("Не удалось проверить локальную базу.")); }, []);
  if (!present && !message) return null;
  async function transfer() {
    setBusy(true); setMessage("");
    try {
      if (!preview) setPreview(await previewTransfer(session));
      else {
        await confirmTransfer(session, preview);
        setPreview(undefined);
        setMessage("Добавлено в личный профиль на устройстве. Статус отправки смотрите в разделе «Синхронизация».");
      }
    } catch (e) {
      setPreview(undefined);
      setMessage(e instanceof Error ? e.message : "Не удалось выполнить перенос.");
    } finally { setBusy(false); }
  }
  return <section className="panel account-panel">
    <h2>Данные с этого устройства</h2>
    {!session.user.emailVerified ? <p>Для переноса подтвердите почту.</p> : <>
      {preview ? <>
        <p>Добавить в личные счета <strong>{session.user.email}</strong> на {session.server}?</p>
        <p>В локальной базе счетов: {preview.source.accounts.length}, операций: {preview.source.entries.length}.
          Будет добавлено счетов: {preview.accounts}, операций: {preview.added}.</p>
        <p>После подтверждения вся объединённая история будет отправлена на сервер.
          Сохранятся курсы аккаунта и его оформление одноимённых категорий. Локальная база останется отдельной копией.</p>
        <div className="account-actions">
          <button className="primary" disabled={busy} onClick={transfer}>Объединить и отправить</button>
          <button disabled={busy} onClick={() => setPreview(undefined)}>Отмена</button>
        </div>
      </> : <button disabled={busy} onClick={transfer}>Проверить перенос</button>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
