# Реестр реализации требований

Синхронизация проверена 24.12.2026. Правила приёмки и значения ID задаёт [системный документ](system-requirements.md). Здесь — навигация по реализации и проверкам, без повторения требований. Наличие теста не означает проверку каждого сценария на реальном устройстве или сервере.

Статусы: **реализовано** — подключено к приложению/API; **MVP** — работает отдельный прежний протокол; **план** — код следующего этапа не подключён. Результаты запусков и ограничения указаны отдельно от статуса кода.

## Аккаунты, семьи и синхронизация

| ID | Статус | Основной код | Автоматические проверки |
| --- | --- | --- | --- |
| LOCAL-01 | Реализовано | [профиль](../src/deviceProfile.ts), [перенос](../src/DeviceTransfer.tsx) | [проверки целостности](../tests/deviceProfile.test.ts), [локальный режим](../tests/e2e/offline.spec.ts). Проверка на устройствах отдельно. |
| AUTH-01 | Реализовано | [AccountApp](../src/AccountApp.tsx), [auth](../server/src/auth.ts), [passwords](../server/src/auth-security.ts) | [auth unit](../server/test/auth.test.ts), [auth UI](../tests/e2e/auth.spec.ts) |
| AUTH-02 | Реализовано, временно выключено в новых установках (`AUTH_MAIL_MODE=disabled`); реальная почта не проверена | [mail](../server/src/auth-mail.ts), [email pages](../server/src/auth-page.ts) | [auth HTTP](../server/test/auth-http.test.ts), [auth unit](../server/test/auth.test.ts), [режим без почты](../tests/e2e/auth-no-mail.spec.ts) |
| AUTH-03 | Реализовано | [AccountApp](../src/AccountApp.tsx), [authClient](../src/authClient.ts) | [auth UI](../tests/e2e/auth.spec.ts) |
| AUTH-04 | Реализовано | [store](../src/store.ts), [AccountApp](../src/AccountApp.tsx) | [profiles](../tests/profiles.test.ts), [financial sync](../tests/financialSync.test.ts) |
| AUTH-05 | Реализовано | [session policy](../server/src/sessionPolicy.ts), [auth store](../server/src/auth-store.ts), [local auth store](../server/src/local-auth-store.ts) | [local sessions](../server/test/local-auth-store.test.ts), [PostgreSQL integration](../server/test/auth-postgres.test.ts) — требует БД |
| FAMILY-01 | Реализовано | [FamilyPanel](../src/FamilyPanel.tsx), [familyModel](../server/src/familyModel.ts) | [families unit](../server/test/families.test.ts), [families UI/API](../tests/e2e/families.spec.ts) |
| FAMILY-02 | Реализовано | [familyModel](../server/src/familyModel.ts), [App](../src/App.tsx) | [families unit](../server/test/families.test.ts), [sync metadata](../tests/financialSync.test.ts) |
| FAMILY-03 | Реализовано | [FamilyPanel](../src/FamilyPanel.tsx), [familyModel](../server/src/familyModel.ts) | [families unit](../server/test/families.test.ts), [families UI/API](../tests/e2e/families.spec.ts) |
| FAMILY-04 | Реализовано | [familyModel](../server/src/familyModel.ts), [financial store](../server/src/financial-store.ts) | [atomic moves](../server/test/families.test.ts), [families UI/API](../tests/e2e/families.spec.ts) |
| FAMILY-05 | Реализовано | [SyncPanel](../src/SyncPanel.tsx), [AccountApp](../src/AccountApp.tsx), [FamilyPanel](../src/FamilyPanel.tsx) | [revocation and local archive](../tests/e2e/families.spec.ts) |
| SYNC-01 | Реализовано | [SyncPanel](../src/SyncPanel.tsx), [сохранение](../src/store.ts), [клиент уведомлений](../src/syncEvents.ts), [канал API](../server/src/syncEvents.ts) | [два сеанса, отложенная запись, минус, потеря ответа, перезапуск, простой](../tests/e2e/financial-sync.spec.ts) |
| SYNC-02 | Реализовано | [syncModel](../server/src/syncModel.ts), [financialSync](../src/financialSync.ts) | [merge/version races](../tests/financialSync.test.ts), [server sync](../server/test/financial-sync.test.ts) |
| SYNC-03 | Реализовано | [store](../src/store.ts), [financial store](../server/src/financial-store.ts) | [backups/in-flight changes](../tests/financialSync.test.ts), [restart/versions](../server/test/financial-sync.test.ts) |

Контракты и подробности: [аккаунты](accounts-requirements.md), [auth API](auth-api.md), [семьи](families.md), [обмен](financial-sync.md), [локальный запуск](local-development.md).

## Финансовый клиент

| ID / область | Статус | Основной код | Автоматические проверки |
| --- | --- | --- | --- |
| ACC-01–02 | Реализовано | [App](../src/App.tsx), [financialModel](../server/src/financialModel.ts) | [model](../tests/model.test.ts), [app](../tests/e2e/app.spec.ts), [currency/date](../tests/e2e/currency-date.spec.ts) |
| TX-01–03 | Реализовано | [App](../src/App.tsx), [financialModel](../server/src/financialModel.ts) | [model](../tests/model.test.ts), [app](../tests/e2e/app.spec.ts), [family permissions](../tests/e2e/families.spec.ts) |
| TX-04 | Реализовано; E2E и физические устройства требуют проверки | [расписание](../src/recurring.ts), [слияние](../server/src/syncModel.ts), [интерфейс](../src/MonthlyPayments.tsx), [транзакция](../src/store.ts) | [два устройства онлайн и офлайн](../tests/e2e/monthly-sync.spec.ts), [календарь, шаг 1/6/12, пауза и повторы](../tests/recurring.test.ts), [совместимость API](../server/test/financial-sync.test.ts), [права семьи](../server/test/families.test.ts), [мобильный и настольный сценарии](../tests/e2e/monthly.spec.ts) |
| CAT-01–03 | Реализовано | [App](../src/App.tsx), [CategoryAppearance](../src/CategoryAppearance.tsx) | [categories](../tests/e2e/categories.spec.ts), [model](../tests/model.test.ts) |
| FX-01–04, DATE-01–02, VIEW-01 | Реализовано | [App](../src/App.tsx), [overviewModel](../src/overviewModel.ts), [financialModel](../server/src/financialModel.ts) | [сводка и группировка на смешанных валютах и 50 000 записях](../tests/overview.test.ts), [currency/date](../tests/e2e/currency-date.spec.ts), [app, восстановление фильтра счетов](../tests/e2e/app.spec.ts), [model](../tests/model.test.ts) |
| ANALYTICS-01–02 | Реализовано | [Analytics](../src/Analytics.tsx), [DateRangePicker](../src/DateRangePicker.tsx), [analyticsModel](../src/analyticsModel.ts), [App](../src/App.tsx) | [analytics unit](../tests/analytics.test.ts), [analytics UI, сворачивание блоков, динамика по категориям, выбор диапазона и ширина таблицы категорий](../tests/e2e/analytics.spec.ts) |
| Импорт Monefy | Реализовано; обработка повторов и непарных строк с согласием | [HistoryImport](../src/HistoryImport.tsx), [monefyImport](../src/monefyImport.ts) | [parser](../tests/monefyImport.test.ts), [import UI](../tests/e2e/import.spec.ts) |
| BACKUP-01; State v1, JSON-копии, транзакции | Реализовано | [financialModel](../server/src/financialModel.ts), [store](../src/store.ts) | [model](../tests/model.test.ts), [profiles](../tests/profiles.test.ts), [app](../tests/e2e/app.spec.ts) |
| UI-01–02 | Реализовано; покрытие частичное | [App](../src/App.tsx), [styles](../src/style.css), [оформление](../src/Appearance.tsx) | [темы и палитры](../tests/e2e/appearance.spec.ts), [desktop/mobile workflows](../tests/e2e/app.spec.ts), [modal backdrop](../tests/e2e/modal-backdrop.spec.ts), [форма и фокус](../tests/e2e/categories.spec.ts), [размер текста и границы полей автоплатежа](../tests/e2e/monthly.spec.ts), [группировка, даты, переход из карточек счетов, сенсорный фокус, сворачивание панелей и прокрутка обзора](../tests/e2e/overview-grouping.spec.ts); полный аудит доступности не выполнен |
| DATE-03, VIEW-00 | Реализовано | [App](../src/App.tsx), [анимация круга](../src/ExpenseDonut.tsx), [расчёт обзора](../src/overviewModel.ts) | [направление свайпа, смена года и суммы до и после отпускания](../tests/e2e/overview-swipe.spec.ts), [остатки и операции](../tests/overview.test.ts); проверка на устройстве необходима |

## Telegram и развёртывание

| Область | Статус | Код / документ | Проверки и оставшаяся работа |
| --- | --- | --- | --- |
| TG-01–03: очередь, справочник, ручной импорт | MVP | [TelegramSync](../src/TelegramSync.tsx), [client model](../src/telegramSyncModel.ts), [bot](../server/src/telegram.ts), [контракт](telegram-integration.md) | [client unit](../tests/telegramSync.test.ts), [UI](../tests/e2e/telegram.spec.ts), [server validation](../server/test/validation.test.ts); эти тесты не подтверждают live Telegram |
| BOT-ACC-01–04, BOT-TX-01–03, BOT-AC-01–21 | План расширения | [требования бота](telegram-bot-requirements.md) | Частичное пересечение с MVP не означает выполнение критериев нового бота. Нужны привязка аккаунта, контекст пространства, счета/категории и серверные права |
| VPS, PostgreSQL, домен, HTTPS, production-почта | Код/инструкции подготовлены; развёртывание не подтверждено | [локальная разработка и переход](local-development.md), [почта](email-setup.md), [старый Telegram runbook](telegram-timeweb.md) | PostgreSQL-тест требует `AUTH_TEST_DATABASE_URL`; runbook Telegram не заменяет развёртывание общего API |
| IOS-01 | Экспериментальная сборка | [workflow](../.github/workflows/ios.yml), [упаковка](../scripts/ios-build.sh), [инструкция](ios.md) | [Успешная сборка unsigned IPA на 97d9202](https://github.com/sandman633/MoneyStatApp/actions/runs/51453560882/job/159000845738); установка, подпись и работа на iPhone требуют проверки |
| IOS-02 | Реализовано; требуется проверка на iPhone | [нативный виджет](../native/ios-widget/QuickWidget.swift), [остатки и тема](../native/ios-widget/WidgetStore.swift), [оформление](../src/Appearance.tsx), [мост](../native/ios-widget/WidgetRoute.swift), [маршрутизация](../src/widgetRoute.ts), [форма](../src/App.tsx) | [unit](../tests/widgetRoute.test.ts), [browser](../tests/e2e/widget-route.spec.ts); [зоны нажатия, длинное название и палитры после переподписи](ios.md) проверяются на устройстве |
| Windows/Electron, Android/Capacitor | Общий UI/API реализован | [Electron](../electron/main.cjs), [Capacitor](../capacitor.config.ts) | Общие стили; Android 15 safe-area и adjustResize в [Manifest](../android/app/src/main/AndroidManifest.xml). Браузерные тесты не заменяют проверку клавиатуры и прокрутки на устройствах |
| Серверные резервные копии и восстановление | Эксплуатационная работа не подтверждена | [требования аккаунтов](accounts-requirements.md) | Проверить расписание, внешнее хранение и восстановление на VPS; локальные пять копий этого не заменяют |

**Решение от 22.12.2026.** Выбран общий серверный сервис команд по разделу 6 [требований бота](telegram-bot-requirements.md). Интеграция и миграция очереди ещё не выполнены. Выбор бесплатного почтового провайдера и настройки production-отправителя остаются открытыми, но больше не блокируют запуск аккаунтов в режиме `disabled`.

## Как поддерживать реестр

При изменении поведения обновить основной документ и соответствующий контракт, затем строку здесь. При появлении нового требования использовать его ID из основного документа. В строке ссылаться на реальные точки входа и тесты; непроверенное окружение отмечать явно. Исторические результаты запусков хранить отдельно в [VALIDATION.md](VALIDATION.md), не выдавая их за текущую проверку.
