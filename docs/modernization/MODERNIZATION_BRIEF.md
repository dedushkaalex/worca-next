# MODERNIZATION BRIEF — worca (v2)

Стек задан человеком 2026-11-07. **Ничего не строится до утверждения этого
документа (gate 3).**

## 1. Стек (утверждён)

| Слой          | Выбор                                                                                     | Версия (проверена в npm 2026-11-07)                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Язык          | TypeScript, `strict`                                                                      | **7.0.2** (нативный компилятор, `tsc` + платформенные бинарники)                                                                                     |
| Runtime       | Node 24 LTS                                                                               | 24.22.2 локально; engines всех пакетов выполнены                                                                                                     |
| Пакеты        | pnpm workspaces                                                                           | 10.33.0                                                                                                                                              |
| Backend       | **Effect TS**                                                                             | **4.1.2** — монолит: `effect/http`, `effect/http-api`, `effect/schema`, `effect/sql`, `effect/cli`, `effect/rpc`, `effect/socket`, `effect/workflow` |
| Node-адаптеры | `@effect/platform-node`                                                                   | **4.1.2** (peer `effect ^4.1.2`, engines node ≥22.19)                                                                                                |
| CLI           | `effect/cli` (внутри `effect@4.1.2`)                                                      | **не** `@effect/cli` — тот остался на Effect 3 (peer `effect ^3.22.2`)                                                                               |
| БД            | **PostgreSQL** (hosted) + **PGlite** (local, embedded Postgres WASM)                      | `@effect/sql-pg` **4.1.2** + `@effect/sql-pglite` **4.1.2** (peer `effect ^4.1.2`; тянет `@electric-sql/pglite` ^0.5.14, latest 0.5.15)              |
| UI            | React + Vite + TypeScript + shadcn/ui                                                     | react **19.3.1**, vite **8.3.6**, `@vitejs/plugin-react` **6.2.1**, tailwindcss **4.3.5**, shadcn CLI latest (копируемые Radix+Tailwind компоненты)  |
| Тесты         | Vitest + `@effect/vitest`                                                                 | vitest **5.1.0**; `@effect/vitest` **4.1.2** (peer `vitest >=5 <6` ✅)                                                                               |
| E2E           | Playwright                                                                                | `@playwright/test` **1.65.0**                                                                                                                        |
| Мутационные   | Stryker                                                                                   | `@stryker-mutator/core` **10.1.1** + `vitest-runner` **10.1.1** (peer `vitest >=2`)                                                                  |
| Линт          | oxlint                                                                                    | **1.92.0**                                                                                                                                           |
| Формат        | oxfmt                                                                                     | **0.77.0**                                                                                                                                           |
| Сборка        | `tsc`/`tsdown` (пакеты), `vite build` (UI), Docker multi-stage                            | —                                                                                                                                                    |
| HTTP-слой     | `effect/http-api` (**Effect Schema**, не Zod) — Express/Fastify/Drizzle **не используем** | встроено в effect 4.1.2                                                                                                                              |

**Почему так:** Effect даёт типизированные ошибки, DI через Layer, конкурентность
и наблюдаемость «из коробки» — это ровно те места, где старый движок держался на
самодельных обёртках. Postgres — единая БД для local/hosted (см. §5.1).
React+shadcn — предсказуемая компонентная модель вместо 42k-строчного `app.js`.

## 2. Совместимость и подводные камни (проверено)

| Находка                                                                   | Последствие / решение                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `@effect/cli@0.77.2` пирится на `effect ^3.22.2`                          | **не используем**; CLI пишем на `effect/cli` из core 4.1.2                                                                |
| `@effect/platform@0.97.2` — это v3                                        | в v4 платформа влита в `effect`; для Node берём только `@effect/platform-node`                                            |
| `@effect/vitest@4.1.2` требует vitest `>=5 <6`                            | vitest 5.1.0 — ок                                                                                                         |
| `@stryker-mutator/vitest-runner@10.1.1` собран/тестирован с vitest 4.1.11 | peer допускает 5.x, но не проверен: сначала прогон мутаций на одном маленьком пакете                                      |
| TS 7 — нативный компилятор                                                | type-check через `tsc`/`tsgo`; **typescript-eslint/type-aware правила пока не берём**, линт — oxlint (без проверки типов) |
| oxfmt 0.77 — до 1.0                                                       | возможны изменения форматирования между минорами; пин точной версии, при блокере — Prettier как fallback                  |
| Effect 4.1.2 — молодая мажорная версия                                    | примеры/статьи в сети часто про v3; сверяемся по Context7 MCP и исходникам; версии пинуем точно                           |
| `@effect/sql-pg` 4.1.2                                                    | драйвер поставляется внутри; `pg` как отдельную зависимость не тащим без проверки                                         |
| `@effect/sql-pglite` 4.1.2                                                | first-party адаптер Effect SQL к PGlite — вариант B не требует самописного клиента                                        |
| PGlite ограничения                                                        | не все расширения Postgres доступны; миграции программные, без `pg_dump`; один процесс/один писатель                      |

## 3. Структура репозитория

```
apps/server      Effect HttpApi + WebSocket + статика UI
apps/cli         effect/cli (bin: worca)
apps/web         React 19 + Vite 8 + shadcn
packages/contracts  Effect Schema: API, события, форматы агентов/workflow/плагинов
packages/core       домен: граф, scheduler, executor, run state machine, artifacts
packages/db         schema + миграции + импортёр SQLite v88 → Postgres
packages/engines    адаптеры claude/codex/copilot/cursor + mock (Effect services)
packages/guardrails компилятор политик
packages/plugins    host API v5 + загрузчик
packages/parity     старый-vs-новый компараторы (CLI/API/БД/файлы)
modernization/worca артефакты методики
```

Старый код остаётся в `src/` и `ui/` до cutover. `modernized/` не используем —
отступление от upstream-конвенции зафиксировано в INTENT.

## 3.1 Репозиторий и процесс коммитов

- Новый код живёт в **приватном GitHub-репозитории** `worca-next`
  (аккаунт `dedushkaalex`; `gh` авторизован, scope `repo` есть).
- Локально — `worca-next/` внутри текущего workspace с собственным `.git`
  (вложенный репозиторий; старый репозиторий не трогаем). В родительский
  `.gitignore` добавляются `worca-next/`, `.npm-cache/`, `.pnpm-store/`.
- Создание — **план утверждён решениями 2026-11-07**; репозиторий создаётся сейчас:
  `gh repo create dedushkaalex/worca-next --private --description "Worca rewrite: Effect 4 + Postgres + React 19" --source worca-next --remote origin --push`
  (первый push — с первым коммитом: план + скелет P1; код — дальше по фазам).
- Первый коммит: скелет монорепо + `docs/modernization/` (копия INTENT,
  PREFLIGHT, ASSESSMENT, CONTRACTS, PARITY_HARNESS, STACK_NOTES, brief).
- Ветки: `main` защищённая, работа — `feat/*` + PR, обязательный CI
  (tsc/oxlint/oxfmt/vitest/vite build, позже Playwright/Stryker).
- Лицензии: `LICENSE` (MIT) + `NOTICE` с атрибуцией baseline worca-cc (MIT,
  SinishaDjukic) и перенесённой методики code-modernization (Apache-2.0).
- Секреты не коммитим: `.gitignore`, secret-scan в CI, никаких ключей в
  `settings.json`-примерах.
- Baseline-репозиторий (`SinishaDjukic/worca-cc`) остаётся источником оракула
  до cutover; upstream не форкаем — новый репозиторий с нуля.

## 4. Фазы и exit criteria

| Фаза                             | Содержание                                                                                                                                                                                                                                                          | Exit criteria                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **P0. Baseline & contracts**     | тег baseline; CLI-матрица (28 субкоманд), API-инвентарь (**465 маршрутов** — уже извлечено, см. `api-inventory.json`), DDL v88 → модель Postgres, форматы agents/workflows/plugins/scripts; карта зависимостей (`TOPOLOGY.json`: 1061 модуль, 4725 рёбер, 6 циклов) | `CONTRACTS.md` + `PARITY_HARNESS.md`; brief утверждён                                                                |
| **P1. Foundations**              | pnpm-монорепо, TS7 strict, oxlint/oxfmt, Vitest 5 + @effect/vitest, PGlite (local) + Postgres (hosted) layers, Docker compose, CI, релиз                                                                                                                            | зелёный CI на скелете; `tsc --noEmit`, `vitest`, `vite build`, `oxlint` зелёные; Postgres поднимается одной командой |
| **P2. Walking skeleton (пилот)** | `packages/contracts` (Effect Schema), граф-модель+валидация, mock-движок, минимальная run state machine, `effect/sql-pg` схема, `worca run --mock`, `POST /api/run` через HttpApi                                                                                   | пилот **PROVEN**: валидация графа совпадает с оракулом, форма записи прогона в Postgres, коды выхода CLI             |
| **P3. Core domain**              | полный graph engine, artifacts, схема Postgres/PGlite (чистый старт), settings/config cascade, guardrails                                                                                                                                                           | parity по модулям; импорт данных без потерь                                                                          |
| **P4. Интеграции**               | движки (claude первым), worktrees/folder-copy, MCP, broker, plugin host v5, memory, schedules/away                                                                                                                                                                  | сторонний плагин API v5 ставится и работает                                                                          |
| **P5. API + CLI parity**         | весь HttpApi + WS, CLI целиком                                                                                                                                                                                                                                      | авто-дифф ответов старый-vs-новый; коды 0/1/2/3                                                                      |
| **P6. UI**                       | React-шелл, маршрут за маршрутом, дизайн-токены                                                                                                                                                                                                                     | Playwright: DOM/a11y + скриншоты ключевых экранов                                                                    |
| **P7. Cutover**                  | shadow, паритет-гейты, релиз 2.0 (без миграции данных — чистый старт)                                                                                                                                                                                               | 2 недели shadow без расхождений; подпись VERIFICATION                                                                |

## 5. Решения, требующие утверждения

### 5.1 Postgres и локальный режим — **РЕШЕНО: вариант B**

Выбран **B**: локально — **PGlite** (embedded Postgres WASM, файл в
`~/.worca-cc/pgdata/`), hosted — настоящий **PostgreSQL**. Диалект и схема
одни и те же; меняется только Layer подключения.

Реализация (проверено): `@effect/sql-pglite@4.1.2` — first-party адаптер
Effect SQL (peer `effect ^4.1.2`, тянет `@electric-sql/pglite ^0.5.14`),
рядом `@effect/sql-pg@4.1.2` для hosted. Оба дают `SqlClient`, поэтому
запросы, миграции и репозитории общие.

Ограничения B (учесть в P1/P3):

- миграции — программные (Effect SQL migrator), без `pg_dump`-дампа;
- не все расширения Postgres есть в PGlite — используем ядро SQL, `JSONB`,
  индексы; экзотику не тянем;
- PGlite — один процесс/один писатель: конкурентность hosted-режима проверяем
  на настоящем Postgres;
- `docker compose` остаётся для hosted-разработки и CI-паритета.

### 5.2 Данные — **РЕШЕНО: чистый старт**

Существующие SQLite-БД (schema v88) новый продукт **не читает**; импортёр не
пишем. Данные пользователей переносятся вручную/экспортом, если понадобится.
Осознанный разрыв: цель — новый продукт, а не миграция инсталляций.

### 5.3 Plugin API — **РЕШЕНО: вариант c (ломаем всё, своя архитектура)**

**Что такое плагин в baseline.** Папка/репозиторий с `worca-cc-plugin.json`
(API v5, согласование через `engines.worca-cc-api`). Плагин может поставлять:

- **taskSources** — источники задач: GitHub Issues, Jira, Azure Boards;
- **chatChannels** — Telegram, Slack, Discord, Teams;
- **agents** — markdown + sidecar (типизированные порты, ask-формы);
- **scripts** — Node/Shell/Python-карточки + meta + тест-кейсы;
- **skills** — SKILL.md-каталог;
- **workflow templates** — графы v2;
- **models** — id, effort, routing env, cost, секреты;
- **mcpServers** — определения MCP-реестра + setup-команды.

В официальном маркетплейсе 12 плагинов (`plugins/`,
`worca-cc-marketplace.json`), есть сторонние (например, `github-source`
v0.3.0). Установка — Marketplace/`worca plugin install`, согласие привязано к
коммиту, секреты хранятся отдельно (0600), обновления ревьюятся.

|     | Вариант                                                                                                           | Объём        | Следствие                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------- |
| a   | Полный v5 (форматы + JS-модули)                                                                                   | максимальный | 100% паритет экосистемы                                    |
| b   | Форматы данных (agents/scripts/workflows/manifest/ask) — v5; JS-модули (task sources/channels/MCP) — новый API v6 | средний      | 12 официальных портируем сами, сторонним — migration guide |
| c   | Ломать всё                                                                                                        | минимальный  | экосистема сбрасывается                                    |

**Решение (2026-11-07):** вариант **c** — совместимость с API v5 не сохраняем.
Проектируем собственную архитектуру плагинов в новой кодовой базе. Официальные
12 плагинов в v1 переписывания не портируем; новые интеграции — отдельной фазой
после паритета ядра. Из scope снимаются: host API v5, JS-модули task
sources/channels, consent/update-flow v5. Форматы данных (agents/scripts/
workflows) остаются полезными как вход для собственного дизайна, но
совместимость с ними не гарантируется.

### 5.4 Прочее

- Baseline-тег `baseline/worca-v1.19.0-rc.1` — можно создать локально?
- Пилот = walking skeleton (§4/P2) — ок?
- Feature freeze до паритета — ок?
- Политика версий: пин точных версий, апгрейд только осознанным PR (не «latest» на каждом `pnpm i`).

## 6. Риски

| Риск                               | Митигация                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| Объём 332k строк                   | только по модулям + пилот; никакого big-bang                                           |
| Effect 4 молодой                   | Context7 MCP для актуальных доков; пин версий; пилот проверяет стек до масштабирования |
| TS 7 / oxlint / oxfmt — новые      | зафиксировать в P1; type-aware линт отложен до зрелости экосистемы                     |
| Stryker + vitest 5                 | сначала один пакет, nightly, incremental                                               |
| Postgres ломает local-first UX     | решение §5.1 до P1                                                                     |
| Активный upstream                  | baseline заморожен; только security-фиксы                                              |
| 20 664 старых теста не переносятся | используем как оракул/спеку                                                            |
| Стоимость мутационных прогонов     | nightly + только изменённые пакеты                                                     |

## 7. Утверждение

```
Approved by: ______________________  Date: __________
Postgres mode: [ ] A  [x] B PGlite локально + Postgres hosted  [ ] C
Data:          [ ] мигрировать v88  [x] чистый старт
Plugin API v5: [ ] сохранить  [x] ломаем всё (своя архитектура)
Repo:          [x] worca-next (private)  [ ] другое имя: __________________
Notes:
```
