# Testing standard — HTTP boundaries for the web UI

**Статус: ПРИНЯТ вместе с T6.2 (2026-11-08).** Дополняет
[`FRONTEND_STANDARD.md`](FRONTEND_STANDARD.md) §14 и
[`CODING_STANDARD.md`](CODING_STANDARD.md) §8: где проходит граница подмены
HTTP и чем именно мокаем. Правило одно: **подменяем границу, а не внутренности**.

## 1. Три уровня

| Уровень | Инструмент | Где живёт | Что подменяется |
|---|---|---|---|
| unit / component | Vitest 5 + Testing Library | `apps/web/src/**/__tests__/` | модуль `@/modules/http` (`vi.mock`) — typed fake |
| contract guard | Vitest 5 | `apps/web/mock/__tests__/` | ничего: декодируем mock payload'ы схемами `@worca-next/contracts` |
| e2e | Playwright | `apps/web/e2e/` | сетевой HTTP-слой: `mock-config-server` через `VITE_API_BASE_URL` |

Unit/component тесты не ходят в сеть и не знают про mock-config-server.
E2E не подменяет `page.route` там, где проверяется реальная HTTP-граница:
подмена — это сам mock-сервер.

## 2. Unit/component: typed fake на границе модуля

```ts
const fetchRuns = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", () => ({ fetchRuns }))
```

- Мокается **публичный API** `@/modules/http`, не `fetch` и не внутренности
  хука. `fetch` мокается только в `modules/http/__tests__`.
- Фикстуры типизированы контрактом (для wire-слоя) или клиентским типом
  (`Run` для ACL-слоя); `any` запрещён.
- Проверяем состояния loading / empty / error / data, retry, отмену запроса и
  guard'ы от устаревших ответов — это быстрые и детерминированные тесты.
- MSW в проекте **не используется**: для unit-уровня достаточно typed fake,
  для e2e — mock-сервера. Автору нового MSW-слоя нужно сначала обосновать его
  в этом документе.

## 3. E2E: `mock-config-server` как HTTP-граница

`apps/web/mock-server.config.ts` поднимает mock API (`mock-config-server` 4.x,
devDependency) на `http://127.0.0.1:5176`; Vite получает
`VITE_API_BASE_URL=http://127.0.0.1:5176/api`. Playwright поднимает **оба**
сервера (`webServer` массив), поэтому `pnpm e2e:web` самодостаточен.

Правила:

- Mock отвечает **только полями контракта** (`RunDto`, `Health`,
  `InstanceIdentity`, `ApiErrorEnvelope`); никаких «удобных» лишних полей.
- Payload'ы строятся типизированными builder'ами из `@worca-next/contracts`
  (`apps/web/mock/fixtures.ts`) и кодируются каноническим JSON-codec'ом.
- `apps/web/mock/__tests__/mock-contract.test.ts` декодирует payload'ы
  контрактных endpoint'ов (`RunDto`, список, `Health`, `InstanceIdentity`,
  `ApiErrorEnvelope`) теми же схемами, что и клиент; изменение контракта ломает
  тест раньше, чем e2e-фикстуру. Mock-only control-body (`/api/__mock/*`) —
  инструментальные, не контрактные; клиент `ApiErrorEnvelope` пока не декодирует
  (structured failures — follow-up, см. FRONTEND_STANDARD §17), тела ошибок
  проверяются contract-тестом и e2e.
- Состояние stateful: `POST /api/runs` → `GET /api/runs` → `GET /api/runs/:id`.
  Первый poll детали переводит `waiting → working` (аналог запуска движком),
  poll детали или списка после 3 s — `working → done` (окно
  `MOCK_POLL_WINDOW_MS` в `apps/web/network.ts`). Workflow-seed также даёт
  `GET /api/runs/:id/steps`, `/events` (cursor append) и `/artifacts`
  (list + content), плюс pause/resume 409.
- Mock-only control surface (не входит в продуктовый контракт):
  `POST /api/__mock/reset` — очистить состояние и toggles;
  `POST /api/__mock/toggles` — `{ runsDelayMs?, runsErrorCode?,
  createErrorCode?, controlErrorCode? }` для loading/error и 409-путей. `runsErrorCode` — стабильный `ApiErrorCode` из
  контракта; HTTP-статус выводится через `API_ERROR_STATUS_BY_CODE`, тело — тот
  же `ApiErrorEnvelope` (пара code↔status проверяется contract guard'ом).
  Сбрасывается в `test.beforeEach`.
- Ошибки контракта воспроизводятся явно: `404` (неизвестный run), `409`
  (`prompt: "conflict"`), `400` (нет `prompt`/невалидное тело), `500` через
  toggle; тела — `ApiErrorEnvelope`.
- Mock-код живёт вне `src` (`apps/web/mock/`, `apps/web/mock-server.config.ts`)
  и **не попадает в прод-бандл**: `src` не импортирует mock (lint
  `no-restricted-imports`), mock-сервер стартует только dev/e2e-скриптом.
- Mock API — **один процесс с общим state/toggle-набором**, поэтому Playwright
  всегда идёт `workers: 1`; Vite `webServer` не переиспользуется
  (`reuseExistingServer: false`), иначе `VITE_API_BASE_URL` не применится к
  чужому dev-серверу.
- Новый endpoint: сначала контракт в `packages/contracts`, затем builder +
  route + запись в `mock-contract.test.ts`, затем e2e.

## 4. Команды

```sh
# mock API отдельно (порт 5176)
pnpm --filter @worca-next/web mock:server     # root: pnpm mock:web

# dev против mock API
pnpm mock:web
VITE_API_BASE_URL=http://127.0.0.1:5176/api pnpm dev:web

# e2e (Playwright сам поднимает Vite + mock API)
pnpm e2e:web
```

## 5. Switch-over на реальный backend

Мок и реальный сервер реализуют один контракт, поэтому переключение — это
только база URL, без правок UI и селекторов:

1. Dev: `VITE_API_BASE_URL=/api pnpm dev:web` — браузер обращается к `/api` на
   том же origin, а Vite проксирует его на `WORCA_API_URL` (по умолчанию
   `http://127.0.0.1:4317/api`; мок-сервер не нужен). CORS не требуется.
2. E2E: `E2E_TARGET=real E2E_API_BASE_URL=http://127.0.0.1:3000/api pnpm e2e:web`.
   Одна база `E2E_API_BASE_URL` (fallback — mock API) уходит и в
   `VITE_API_BASE_URL`, и в контрактные запросы e2e-хелперов; control-запросы
   `/api/__mock/*` остаются на mock-origin. Playwright в этом режиме не
   стартует mock-сервер; mock-only сценарии
   (empty-state при неизвестном backend, loading/error toggles, `409`,
   lifecycle до `done`) помечены `test.skip` с причиной. Проводка switch-over реализована, но полная приёмка real-режима
   ждёт T3.2 (GET runs на main) и T5 (engine-driven progress): контрактные
   сценарии (redirect/data, not-found, health/identity, 404) менять селекторы не
   должны; lifecycle снимается со skip после engine.
3. Контрактные проверки остаются те же: `mock-contract.test.ts` +
   серверные тесты `apps/server/src/__tests__` + Sych/CI.
4. После переключения e2e против реального backend запускать только на
   локальном/подконтрольном стенде: тесты создают прогоны.

CI-джоба `web-e2e` всегда работает в mock-режиме (детерминированно, без БД и
движков), поэтому `test.skip(IS_REAL_API, …)` не ослабляет ни один проверяемый
CI сценарий: в mock-режиме выполняются все 14 flow (было 5 с `page.route`).
Skip включается только в opt-in real-режиме, где до T3.2/T5 эти состояния
(loading/error toggles, `409`, engine-driven `done`) физически не воспроизвести;
удаление сценария вместо skip было бы реальным ослаблением.

## 6. Явные пробелы mock API (без dead UI)

Реализованы контрактные endpoint'ы: `GET /api/health`, `GET /api/identity`,
`GET/POST /api/runs`, `GET /api/runs/:id`, `/steps`, `/events` (after/limit),
`/artifacts`, `/artifacts/:artifactId/content`, `POST …/cancel|pause|resume`.
**Не реализованы** и не используются UI: live-events (WS/SSE), approval answer,
server-side пагинация списка. Это осознанные пробелы; при добавлении endpoint'а —
см. §3 (контракт → mock → contract-test → e2e).

## 7. Чек-лист

- [ ] Unit-тест мокает `@/modules/http`, а не `fetch`.
- [ ] E2E-сценарий использует mock API, а не `page.route`.
- [ ] Новый payload добавлен в `mock-contract.test.ts` и декодируется.
- [ ] Mock-only сценарий помечен `test.skip(IS_REAL_API, …)`.
- [ ] `pnpm test:web` и `pnpm e2e:web` зелёные; mock-код не импортируется из `src`.

## 8. Temp-каталоги в тестах (T5.6a)

`TMPDIR` (и любой temp-корень, передаваемый тесту) **не должен находиться внутри checkout**:
worktree/copy-fixtures запускают `git init`/`git commit`; если temp-путь оказался внутри
репозитория, git-команды могут задеть вложенный/родительский репозиторий (rogue `init`
commit, удаление `.dsh/skills/**`). Правило:

- fixtures создаются через `mkdtemp(join(os.tmpdir(), ...))` и **явно проверяются**:
  resolved fixture root не лежит внутри `git rev-parse --show-toplevel`;
- тест, который подменяет `TMPDIR`, обязан восстановить env и проверить, что
  `HEAD`/`git status --porcelain` enclosing-репозитория не изменились;
- прогон в CI: `TMPDIR` вне checkout (обычный `/tmp`), `pnpm ci:local` — дефолт.
