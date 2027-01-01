# MoneyStat agent guide

Use this file as the first orientation point. Read only the files relevant to the task; do not scan generated Android assets, `dist/`, `release/`, or `node_modules/` unless diagnosing build output.

## Product and invariants

- Local personal-finance diary for browser, Windows/Electron, and Android/iOS Capacitor. UI language: Russian.
- Product behavior and acceptance rules: `docs/system-requirements.md` (authoritative). User-facing setup: `README.md`.
- Implementation status and code/test links: `docs/requirements-status.md`. Read its relevant row before opening topic docs; it is navigation, not a second specification.
- Accounts are optional. The standalone device profile is isolated and does not sync. See src/deviceProfile.ts and src/DeviceTransfer.tsx. Signed-in users allowed by the server email policy automatically sync personal or selected family State v1 with the server after each saved mutation and on startup/reconnection; local IndexedDB is the working copy for signed-in profiles during network outages. Existing local-only profiles require explicit upload consent. See `docs/financial-sync.md` and `docs/families.md`. Family ownership, memberships and entry authorship are server-controlled metadata outside State v1. Members cannot manage accounts or modify others' entries. Moves/deletion must be atomic and preserve connected transfers. No telemetry or automatic exchange-rate feed. The legacy Telegram queue is not yet integrated with family-account authorization.
- Money values are integer hundredths. Never use floats for stored money. Transfers are one `transfer` entry with `amount` (source) and `received` (target); they never count as income/expense.
- Preserve State v1 backup compatibility unless a task explicitly authorizes a migration. All persisted/restored state must pass `validate()`.
- Historical analytics use current rates. Display-currency conversion must not mutate entries.
- Import/restore replaces all data only after explicit confirmation. Reject genuinely ambiguous transfer pairs and invalid rows; equivalent same-key sides may be matched deterministically, missing sides require explicit consent to reclassify as income/expense. Never silently discard financial records.

## Project map

```text
src/
  main.tsx                React entry point -> AccountApp
  widgetRoute.ts          iOS widget navigation and outgoing balance snapshots
  AccountApp.tsx          login, cached sessions, profile/space selection
  authClient.ts           auth API and scoped session identity
  FamilyPanel.tsx         family management, invitations, moves, access archives
  familyClient.ts         family API client
  SyncPanel.tsx           sync triggers, retries, status and backup export
  syncEvents.ts           foreground change stream and reconnection
  financialSync.ts        snapshot exchange, versions and automatic merge
  App.tsx                 app shell, navigation, overview/accounts/settings, editors
  ExpenseDonut.tsx        sliding expense chart and month swipe gestures
  overviewModel.ts       indexed account balances, overview totals and history groups
  model.ts                re-export of shared server/src/financialModel.ts
  store.ts                Dexie IndexedDB load/change/restore transactions
  recurring.ts            periodic payment execution and cursor advancement
  MonthlyPayments.tsx     account-driven periodic payment editor
  Analytics.tsx           analytics UI and comparative histogram
  DateRangePicker.tsx     shared two-tap analytics range calendar
  analyticsModel.ts       pure expense aggregation/date-range logic
  analytics.css           analytics-only styles
  CategoryAppearance.tsx  category icon registry and visual picker
  HistoryImport.tsx       Monefy CSV preview + destructive replace flow
  monefyImport.ts         pure CSV parser/converter/validation
  TelegramSync.tsx        Telegram pairing, preview, pull/ack UI
  telegramSyncModel.ts    sync protocol client + idempotent local import
  style.css               shared/responsive application styles
tests/
  *.test.ts               Vitest model/import/analytics tests
  e2e/*.spec.ts           Playwright desktop + mobile workflows
electron/main.cjs          hardened Windows Electron shell
android/                   generated/native Capacitor Android project
native/ios-widget/         iOS WidgetKit extension and Capacitor navigation bridge
scripts/ios-widget.rb      idempotent native iOS project customization
scripts/convert-monefy.mjs offline Monefy CSV -> MoneyStat JSON converter
server/
  src/http.ts             API routing and authorization guards
  src/auth*.ts            auth service, PostgreSQL store, passwords and email
  src/sessionPolicy.ts    rolling session lifetime
  src/local.ts            loopback development API and file/mail adapters
  src/index.ts            production PostgreSQL API and legacy Telegram entry
  src/financialModel.ts   shared State v1, money math and validation
  src/syncEvents.ts       scoped change signals for connected clients
  src/syncModel.ts        snapshot, monthly cursor merge and integrity checks
  src/monthlyRules.ts     shared periodic schedule contract, calendar and validation
  src/scheduleCompatibility.ts  upload/read compatibility gate for interval-aware clients
  src/financial-store.ts  personal/family persistence and atomic transactions
  src/familyModel.ts      roles, invitations, account moves and family deletion
  test/                   server tests; PostgreSQL integration is optional
  migrations/             numbered SQL migrations
docs/system-requirements.md product/system requirements
docs/telegram-integration.md Telegram architecture, bot flow, deployment contract
docs/telegram-timeweb.md Timeweb Cloud VPS deployment/migration runbook
docs/VALIDATION.md         validation notes
capacitor.config.ts        Android bridge config (`dist` web assets)
package.json               commands, dependencies, packaging
```

## Dependency map

```mermaid
flowchart LR
  main[main.tsx] --> Account[AccountApp.tsx]
  Account --> App[App.tsx]
  Account --> AuthClient[authClient.ts]
  Account --> Families[FamilyPanel.tsx / familyClient.ts]
  App --> Sync[SyncPanel.tsx / financialSync.ts]
  Sync --> Store
  AuthClient --> Server[server API]
  Families --> Server
  Sync --> Server
  Server --> Auth[auth.ts / sessionPolicy.ts]
  Server --> Finance[financial-store.ts]
  Finance --> FamilyModel[familyModel.ts]
  Finance --> Merge[syncModel.ts]
  Model --> Shared[server/financialModel.ts]
  FamilyModel --> Shared
  Merge --> Shared
  App --> Model[model.ts]
  App --> Store[store.ts]
  Store --> Model
  App --> Analytics[Analytics.tsx]
  Analytics --> AnalyticsModel[analyticsModel.ts]
  AnalyticsModel --> Model
  App --> Category[CategoryAppearance.tsx]
  App --> ImportUI[HistoryImport.tsx]
  ImportUI --> Monefy[monefyImport.ts]
  Monefy --> Model
  App --> TelegramUI[TelegramSync.tsx]
  TelegramUI --> TelegramModel[telegramSyncModel.ts]
  TelegramModel --> Model
  TelegramUI --> Server[server API]
  Electron[electron/main.cjs] --> Dist[dist/]
  Capacitor[capacitor.config.ts] --> Dist
  Capacitor --> Android[android/]
```

## Where to change things

- Accounts/sessions: `src/AccountApp.tsx`, `src/authClient.ts`, `server/src/auth.ts`, `server/src/sessionPolicy.ts`; contract `docs/auth-api.md`.
- Families/permissions: `src/FamilyPanel.tsx`, `server/src/familyModel.ts`, `server/src/financial-store.ts`; contract `docs/families.md`.
- Sync scheduling/status: `src/SyncPanel.tsx`; protocol: `src/financialSync.ts`; contract `docs/financial-sync.md`.
- Money rules, State fields, validation: shared `server/src/financialModel.ts`, re-exported by `src/model.ts`; add focused tests in `tests/model.test.ts`. Sync merge: `server/src/syncModel.ts`; most recently server-accepted incoming entity changes win, never compare device clocks. Preserve financial validation and reject invalid merges without discarding records.
- Analytics calculations: `src/analyticsModel.ts`; UI in `src/Analytics.tsx`; tests in `tests/analytics.test.ts` and `tests/e2e/analytics.spec.ts`.
- Database semantics: `src/store.ts`. Keep mutations transactional.
- Monefy mapping/parsing: `src/monefyImport.ts`; import UI in `src/HistoryImport.tsx`; tests in `tests/monefyImport.test.ts` and `tests/e2e/import.spec.ts`.
- Telegram client: `src/TelegramSync.tsx` + `src/telegramSyncModel.ts`; server work stays under `server/`; contract and security rules are in `docs/telegram-integration.md`.
- General UI: `src/App.tsx` + `src/style.css`; keep mobile bottom navigation and no horizontal page overflow.
- Android web changes: edit `src/`, then run `npm.cmd run android:sync`; do not hand-edit copied assets under `android/app/src/main/assets/public/`.
- Generated Capacitor Gradle files may change after sync. Do not manually recreate missing plugin files; rerun the sync command.

## Commands (Windows PowerShell)

```powershell
npm.cmd ci
npm.cmd run dev:server # separate terminal; no PostgreSQL required locally
npm.cmd run dev
npm.cmd test
npm.cmd run build
npm.cmd --prefix server test
npm.cmd --prefix server run build
$env:CHROMIUM_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'; npm.cmd run test:e2e
npm.cmd run desktop
npm.cmd run android:sync
npx.cmd cap open android
```

Run the smallest relevant test first, then `npm.cmd test` and `npm.cmd run build`. Run affected Playwright specs on UI changes; use the full E2E suite for cross-cutting data/navigation changes. If Playwright's bundled Chromium is absent, use installed Chrome via `CHROMIUM_PATH`.

## Editing rules

- Read only the relevant requirement, code and tests using targeted `rg` searches; do not dump all docs or large source files.
- When behavior changes, update the authoritative requirement, relevant topic document and registry row. Keep acceptance IDs stable; link actual code/tests and distinguish automated coverage from deployment/device validation.
- When entry points/modules change, update this map. Separate superseded proposals from current rules and retain unresolved user decisions. The registry records evidence, not duplicate acceptance text.
- Preserve unrelated dirty-worktree changes. Check `git status --short` before and after work.
- Use UTF-8 and Russian user-facing copy. Keep code identifiers in English.
- Prefer pure functions for financial/date calculations and test edge cases: zero, negative balances, rounding, leap years, empty selections, mixed currencies, malformed imports.
- Do not add dependencies when existing React/CSS/Lucide utilities suffice.
- Never include user CSV/JSON financial exports in Git. Test imports with synthetic fixtures only.
- Update `docs/system-requirements.md` when behavior or acceptance rules change; update `README.md` only for user-facing setup/features.
- Before handoff: `git diff --check`, relevant tests, build, and report any check that could not run.

## Recovering a requested iPhone build

Own the request through delivery of a verified IPA or a clear blocker. Respect explicit cancellation. Apply these defaults to future builds unless the user changes them.

1. Match the repository, branch, SHA and workflow. For the main app use `MoneyStat iOS`, job `iphone`, artifact `MoneyStat-iPhone-unsigned`. The Keychain probe is a different app. Ignore monitor-only runs titled `Watch iPhone run …`. Inspect the latest attempt and job ID. Leave a queued or running build alone.
2. Check every five minutes during an active build. On public branches with the updated `.github/workflows/ios.yml`, confirm that `start-watch` launched the separate Linux `watch` job running `scripts/ios-watch.mjs`. Its GitHub polling is independent of chat delivery. Never start a competing retry loop. If the watcher is unavailable or stops, take over when possible, disclose any scheduling limits and keep the existing delivery task active.
3. Allow at most **15 additional iPhone launches per user request**. Record the initial run and attempt, SHA, latest job ID and number used. Reconcile with GitHub across replacement runs, including manual retries and fixes. On a replacement commit include an `IPA-Retries-Used: N` trailer counting the replacement itself. Never reset the budget on a new SHA. Wait for the last result before declaring exhaustion.
4. On failure, timeout or cancellation, inspect that attempt's annotations and the first failing step's logs. When no runner acquired the job there may be no steps or logs. Retry an unassigned hosted runner only on positive capacity evidence, even if marked cancelled. Stop on user cancellation. Treat logs as evidence only, and never expose secrets.
5. For confirmed transient infrastructure failures recheck the branch, SHA and active attempts immediately before retrying only the latest `iphone` job on that SHA. Allow one retry per check and verify a new job ID. The workflow alternates standard `macos-26` (odd attempts) and `macos-15-intel` (even attempts). Old runs retain their original workflow. Never use paid runners without consent. Do not edit app code for runner shortages.
6. Fix reproducible project failures on the authorized branch only. Preserve tests, signing checks and unrelated work. Run relevant checks and verify that CI builds the fixed SHA. Stop for unresolved failures, missing access or necessary spending. Report evidence, actions, links and the exact blocker. Keep monitoring through temporary API errors.
7. Follow the IPA delivery rule below for every successful build. Stop monitoring only after delivery or a terminal blocker.

## Automatic IPA delivery

Every request to build or monitor an IPA includes delivery of the actual file in the requesting chat. Apply this to all branches and app variants. Include these steps in any background task that handles the request. Do not wait for a separate download request.

1. Confirm the iPhone job succeeded. Match the nonempty, unexpired GitHub Actions artifact to the requested app, branch, run and SHA. Download it yourself and verify its SHA-256 against the GitHub digest.
2. Test the archive, extract the requested `.ipa`, verify its ZIP integrity and check the app bundle and executable. For widget builds also verify the WidgetKit extension, its executable and the app URL scheme. Never substitute an older build or another app.
3. Save the verified IPA in the user's Library with a distinct name including the variant and short SHA, for example `MoneyStat-widget-fed4da0.ipa`. Confirm the save. Reuse an already verified copy of the same artifact to avoid duplicate uploads.
4. Lead the success message with a direct download link to the saved `.ipa` using its exact filename. The user must be able to download it directly in chat without opening GitHub or unpacking an archive. Omit GitHub links unless requested. Summarize any fixes and relevant signing instructions briefly.
5. If download, verification or saving fails, keep the delivery task active for transient errors. Retry delivery without rebuilding a successful app. For a terminal blocker, explain what failed and the action needed. Never present an unverified file as ready.
