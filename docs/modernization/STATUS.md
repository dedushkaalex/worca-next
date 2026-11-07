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
