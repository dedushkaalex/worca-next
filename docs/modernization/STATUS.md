# STATUS — worca modernization

Обновлено: 2026-11-07 (goal round 1, продолжение).

## Готово (P0)

- `api-inventory.json` — **465** HTTP-маршрутов (GET 186, POST 198, PUT 27,
  PATCH 16, DELETE 38) с файлом и строкой.
- `CONTRACTS.md` — CLI (28 субкоманд, коды выхода, флаги), API (префиксы,
  auth, WS), БД (**75 таблиц**, v88), форматы (agents 35, scripts 18,
  workflow v2, plugin manifest API v5), раскладка `~/.worca-cc/`, матрица
  паритета, открытые пункты.
- `TOPOLOGY.json` + `_tools/import-graph.mjs` — 1061 модуль, 4725 рёбер,
  38 entry points, 6 циклов; топ fan-in: `projects.mjs` (99), `settings.mjs`
  (73), `db.mjs` (69).
- `PARITY_HARNESS.md` — спецификация компараторов (CLI/HTTP/WS/БД/форматы/UI),
  отчёт, CI, порядок внедрения.
- `STACK_NOTES.md` — проверенные версии + подтверждённые Context7 API Effect v4
  (HttpApi/NodeHttpServer, effect/cli, PgClient/PgMigrator).
- **Context7 MCP подключён и работает**: сервер v4.5.0 в профиле `web`,
  инструменты `resolve-library-id`/`query-docs` отвечают.

## Не готово / блокеры

- **Gate 3:** brief v2 не утверждён. Открыты: Postgres-режим (§5.1 — A/B/C),
  миграция данных v88 (§5.2), совместимость plugin API v5 (§5.3), baseline-тег,
  пилот, feature freeze.
- Полный DDL и каталог WS-событий — нужен запуск старого сервера (`npm ci`).
- `npm ci` заблокирован песочницей (`~/.npm` EROFS) — нужен полный доступ или
  кэш в workspace.

## Решения

- Postgres: **B** — PGlite локально + Postgres hosted (`@effect/sql-pglite` 4.1.2,
  first-party адаптер; один `SqlClient` и одна схема).
- Данные: **чистый старт** — SQLite v88 не читаем, импортёр не пишем.
- Plugin API: **c** — ломаем всё, проектируем свою архитектуру плагинов;
  официальные 12 в v1 не портируем (см. brief §5.3).
- План утверждён решениями 2026-11-07 → репозиторий `worca-next` создаётся.

## Репозиторий

- Приватный GitHub `worca-next` создаётся **после утверждения brief**
  (`gh` авторизован как `dedushkaalex`, scope `repo`; имя/владелец — в brief
  §3.1). Локально — `worca-next/` с собственным `.git`; первый push после
  зелёного P1. Первый коммит включает `docs/modernization/`.

## Следующий шаг

1. Утвердить brief v2 → P1.
2. P1: pnpm-монорепо, TS7 strict, oxlint/oxfmt, Vitest 5 + @effect/vitest,
   Docker Postgres, CI; доказать стек на скелете.
3. P0-добор: DDL/WS/env/settings — после `npm ci`.

## P1 — foundations (2026-11-07)

Готово:

- pnpm-монорепо (`apps/*`, `packages/*`, `tools/*`) + pnpm catalog для Effect-версий.
- TS 7.0.2 strict + `@effect/tsgo` 0.67.5: `effect-tsgo tsc` и
  `effect-tsgo diagnostics --strict` (0 ошибок).
- oxlint 1.92 (type-aware через `oxlint-tsgolint` 7.0.2006) + Effect-пресет
  `@effect/tsgo/oxlint-presets/recommended.json` + кастомный плагин
  `tools/oxlint-plugin` (правило `worca/padding-around-multiline-statements`).
- oxfmt 0.77 (`.oxfmtrc.json`: printWidth 100, без точек с запятой).
- Lefthook: pre-commit (oxlint+oxfmt только staged-файлов) и pre-push
  (typecheck + Effect diagnostics). Per-edit: `pnpm check:file <path>` +
  инструкция в `AGENTS.md` (в DSH нет нативного post-edit hook-плагина).
- Контракты на **Effect Schema** (`packages/contracts`): graph v2, agent meta.
- DDD: ADR-0001, `packages/domain/src/graph` (чистая доменная валидация V1–V9).
- 25 тестов (Vitest 5) зелёные, формат/линт/типы зелёные, lockfile закоммичен.

Дальше: PGlite+Postgres слои, `apps/server` (HttpApi) + `apps/cli` (effect/cli)
walking skeleton, затем пилот PROVEN.


## P2 — walking skeleton (2026-11-07, round 3)

- `packages/domain`: `Run` schema (branded id, status, DateTimeUtc) + `newRun`.
- `packages/db`: PGlite/PG layers with inline migrations, `RunsRepository`
  (SQL + in-memory test implementation).
- `apps/server`: Effect `HttpApi` — `GET /api/health`, `POST /api/runs`,
  `GET /api/runs/:id`, `GET /api/runs` + OpenAPI and Scalar docs; served by
  `NodeHttpServer`.
- Tests: 28 green (contracts, graph V1–V9, repository on in-memory PGlite,
  HTTP through `HttpApiTest`).
- Quality: 0 TS errors, 0 lint errors, `effect-tsgo diagnostics --strict`
  0 errors; oxlint rule `max-lines-per-function` = 80 (error) — validator split
  into 9 rule functions.
- Aliases: `@worca-next/*` workspace packages + `tsconfig` paths + Vitest
  `resolve.alias`.

## Coding standard applied (2026-11-07, round 4)

`docs/standards/CODING_STANDARD.md` accepted; Phase A and the first slice of B/C applied:

- Zero-warning policy: `pnpm lint` = gate with the single allowlist
  `effecttsgo(unstable-api-usage)`; every limit (80 lines/function, 300/file,
  complexity 10, params 3, statements 15, depth 3) is `error`.
- Layer ban: `packages/domain/**` cannot import `@worca-next/db`, `effect/http*`,
  `effect/sql*`, `node:*`.
- CI: frozen install, `.nvmrc` (24), typecheck, Effect diagnostics, lint gate,
  format, tests, build; `pnpm verify` is the single pre-push/CI command.
- Contracts: `Health`, `CreateRunInput`, `RunId`, `RunStatus`, `RunNotFound` moved
  to `packages/contracts`; graph regexes/kinds/limits are single-sourced there.
- Errors: unified `{ error, message?, code? }` envelope (T1.8) for 400/404/500;
  `GET /api/runs/:id` → 404 envelope; request-decode failures → 400 envelope via
  global router middleware; unexpected defects → 500 envelope without internal
  text; 403/409 producers deferred to T3.1/T3.2.
- DB: `TIMESTAMPTZ` + `CHECK` on status; ISO projection via `to_char`; row schema
  in its own module.
- Tests: contracts tests moved to `src/__tests__`; 17 files / 146 tests green (T1.8).
- Parity: `packages/parity/scripts/graph-differential.mjs` — baseline vs port,
  **73** fixtures with error/warning sinks compared on the implemented set
  **V1–V31** (V22 included); baseline oracle: 43/43 tests. The corpus is split
  per area (`graph-differential-fixtures.mjs` for base rows,
  `graph-differential-session-fixtures.mjs` for V25–V30,
  `graph-differential-role-review-fixtures.mjs` for the V31 provider rows,
  `graph-differential-type-fixtures.mjs` for the V3 empty-key and V8 or-output
  rows, `graph-differential-script-fixtures.mjs` for the V4 script sidecar rows)
  because of the 300-line scripts cap; the runner concatenates all five lists.
  Script sidecars have their own probe: `script-meta-differential.mjs` compares
  baseline `script-meta.mjs` errors/warnings/normalized meta over a 54-sidecar
  corpus (best-effort meta compared on error cases too).
  The clean side is a consolidated clean graph plus targeted clean rows
  (V17 task/agent/session config, V18 two task inputs, V19 blocking→End,
  V23/V31 agent config, V28 loop inside the closure, sessions, V4 clean script
  ports).

Remaining from the standard: 403/409 envelope producers (T3.1/T3.2),
turbo/build outputs (P3), `apps/cli` skeleton, module split under
`apps/server/src/modules/**`, Stryker/Playwright configs when their first real
target exists.
