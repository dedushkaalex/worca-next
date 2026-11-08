# Coding standard — worca-next

**Статус: ПРИНЯТ 2026-11-07.** Phase A и первая часть B/C применены (см. §15).
Остаток — по мере фаз.

Источники: [research/billing-service.md](research/billing-service.md) (NextTickIT/billing-service,
Effect 3.21.4) и [research/worca-next.md](research/worca-next.md) (наш код + bankai).
Важно: billing-service — Effect **3**, мы на Effect **4.1.2**; из него берём политику
и структуру, а не API (таблица перевода — в research §8.0).

`MUST` — обязательное правило, `MUST NOT` — запрет, `SHOULD` — сильная рекомендация
(отклонение объясняется в PR). В колонке «Enforcement»: `lint` — машинно,
`CI` — проверка в пайплайне, `review` — глазами ревьюера, `—` — соглашение.

## 1. Принципы

1. **Домен чистый, границы явные.** Домен не знает про HTTP, БД, файлы и env.
2. **Типы из схем.** Никаких вручную написанных типов, дублирующих Schema.
3. **Ошибки типизированы на границе, дефекты — для невозможного.** `throw` запрещён.
4. **Один способ делать вещь.** Один стиль сервиса, один способ декодирования,
   одна точка маппинга ошибок в HTTP, одно место для тестов.
5. **Машинно то, что можно машинно.** Размеры, слои, импорты, формат — линтером.
6. **Маленькие функции и файлы.** Никаких god-файлов (baseline: 9 600 строк).
7. **Тесты — часть контракта.** Нет production-кода, существующего только для тестов.

## 2. Структура репозитория (DDD)

```
apps/server/src/
  api.ts                 # HttpApi definition (schemas live in contracts)
  handlers/<context>.ts  # тонкие адаптеры: decode → application → encode
  server.ts              # composition root: routes + layers
  main.ts                # process entry: env/config → ServerLive → runMain
  modules/<context>/     # когда контекст перерастает один файл
    application/         # use cases (Effect programs)
    infrastructure/      # repos/adapters (SQL, git, fs, process)
    api/                 # endpoints + handlers для контекста
apps/cli/src/…           # effect/cli, тонкие команды
apps/web/…               # React 19 + Vite (позже)
packages/contracts/src/<entity>.ts   # shared kernel: схемы, id, ошибки, константы
packages/domain/src/<context>/       # сущности, политики, порты (чистый)
packages/db/src/                     # SqlClient-слои, репозитории, миграции
packages/engines/src/                # EngineAdapter-порт, движки, детерминированный mock
packages/execution/src/              # ExecutionBackend-порт, in-process backend, single writer
packages/parity/src/                 # старый-vs-новый компараторы (P3+)
tools/oxlint-plugin/                 # домовые lint-правила
```

**Контексты:** `runs`, `workflows`, `projects`, `engines`, `guardrails`,
`schedules`, `platform` (db/http/config), `parity`. Контекст = папка; имя
существительное: агрегат в единственном числе (`run`), сервис/коннектор — во
множественном (`sinks`); правило одно на весь репозиторий.

**Правило зависимостей:**

```
contracts  ←  domain  ←  application  ←  infrastructure / api
```

- `packages/contracts` MUST NOT импортировать ничего из репозитория.
- `packages/domain` MUST NOT импортировать `@worca-next/db`, `effect/http*`,
  `node:*`, БД/fs/process и другие контексты.
- `apps/server` и `packages/db` — единственные, кто знает про SQL/HTTP.
- Enforcement: `no-restricted-imports` в `.oxlintrc.json` по `overrides` (файлы
  `packages/domain/src/**`), `import/no-cycle`, `exports` пакетов.
  Сейчас это **не** enforced — ADR-0001 обещает, но правил нет; закрыть в §15.

## 3. Владение контрактами

- Публичная форма (request/response, событие, persisted entity, id, enum) живёт
  **только** в `packages/contracts/src/<entity>.ts`; в модулях — никогда.
- Типы всегда `Schema.Schema.Type<typeof X>`; create/update — `Schema.omit`/
  `Schema.extend`, не переписывать.
- Брендированные id — один паттерн: `Schema.String.pipe(Schema.brand("RunId"))`,
  тип `typeof X.Type`; декодирование на границе.
- Константы и regex (kinds, port types, limits, id-паттерны) — **один** дом в
  `packages/contracts`; в domain/validation их дублировать нельзя (T1.1).
- Дискриминант → `Schema.Union` по `_tag`/`name`, не «широкая база с optional».
  Каrv-out: заведомо непрозрачные payload'ы (`Record<string, unknown>`) —
  только у границы, с комментарием почему.
- Ошибки-контракты — `Schema.TaggedError` в contracts; HTTP-статус вешается на
  endpoint в `apps/server`, домен про HTTP не знает.

## 4. Effect TS 4.1.2

1. **Сервисы:** `class X extends Context.Service<X, Shape>()("worca-next/<path>/X")`.
   Реализация — **record of functions**, не класс с `this`.
2. **Tag — только для реального ресурса или точки замены** (Sql, очередь,
   очередь наружу, конфиг, clock). Бизнес-шаг — обычная функция, переданная
   параметром. Это правило billing-service §11 — берём.
3. **Слои:** фабрики `makeX(config)` / `xLive(config)`; один composition root на
   процесс (`server.ts`, `main.ts`); домен не читает env и не создаёт слои.
4. **Стиль:** `Effect.gen` для inline; `Effect.fn("Name")` для переиспользуемых
   функций с трейсингом, `Effect.fnUntraced` в hot paths; запрещены обёртки,
   которые только возвращают `Effect.gen`.
5. **Ошибки:** `Schema.TaggedError` для ожидаемых; `Effect.die` — для
   невозможных состояний (с логом); `Effect.orDie` — только на мапнутых дефектах,
   не для ожидаемых 404/409.
6. **Промисы:** внешние Promise — `Effect.tryPromise`; в домене нет «голых»
   Promise/async-функций.
7. **Конфиг:** `Config`/`ConfigProvider` + `Redacted` для секретов; валидация на
   старте (порт, DATABASE_URL); env-контракт — в `docs/standards/ENVIRONMENT.md`.
8. **Логи:** один JSON `Logger`-слой, `Effect.annotateLogs`, грепабельные имена
   событий; `console.*` в `src` запрещён (кроме entrypoint-аварий).
9. **Время:** `DateTime`/`Clock`; в тестах `TestClock`, где время важно.

## 5. Schema

- Schema-first: DTO/строка — `Schema.Struct`, сущность — `Schema.Class` (с
  брендом), контракт — `Struct`/`Union`.
- Декодируем **на каждой границе**: HTTP body/params/query, очередь, ответ
  провайдера, файл; на выходе — encode. Внутри — уже типизированные значения.
- Внешние ответы: `onExcessProperty: "preserve"`; неизвестное внутреннее
  сообщение очереди — дефект, не retryable-ошибка.
- Время: `DateTimeUtc` в домене, `DateTimeUtcFromString` на границе JSON/БД,
  `TIMESTAMPTZ` в Postgres. Один формат на весь путь.
- Числовые enum — только если реально храним число (`Schema.Enums`); иначе
  `Schema.Literal`.

## 6. Данные, SQL, миграции

- Доступ — `sql` tagged templates (`effect/sql`) + **одна** row-схема на таблицу и
  один хелпер `decodeRow`; ORM-магии нет.
- Идентификаторы в SQL — `snake_case`; список колонок выводится из схемы, не
  дублируется руками.
- `RETURNING` + `requireRow` (die на отсутствии, где инвариант гарантирует);
  «не найдено» — `Option`, не `null`.
- Транзакции — `sql.withTransaction`; блокировки — `FOR UPDATE`/`SKIP LOCKED` где
  инвариант требует.
- SQLSTATE → типизированная ошибка — в `packages/db` (23505 → Conflict), не в API.
- Миграции — типизированные модули (`Record<id, Effect>`), применяются на старте;
  fail-closed проверка «в БД есть миграция, которой нет в коде».
- Базовые типы: `TIMESTAMPTZ` для времени, `TEXT + CHECK` для enum, деньги —
  целые minor units.
- Никакого `Effect.orDie` без лога; ошибки БД не текут в домен сырыми.

## 7. HTTP и CLI

- Один endpoint = одно объявление: `HttpApiEndpoint` с payload/params/query
  схемами, `success`, `error`; хендлер — тонкий, без бизнес-логики.
- Ошибки endpoint'а объявлены схемами; ожидаемые: 400 (decode), 404 (нет
  ресурса), 409 (конфликт/идемпотентность), 403; всё непойманное → 500 без
  внутреннего текста. Тело ошибки: `{ error, message?, code? }`.
- `Effect.orDie` в хендлерах запрещён для ожидаемых исходов (T1.8: `RunNotFound` →
  404-envelope; непойманные дефекты → 500-envelope).
- OpenAPI генерируется из схем; `/docs` — Scalar.
- CLI: `effect/cli`, команды декларативные; коды выхода 0/1/2/3 — контракт;
  `--json` — стабильный машиночитаемый вывод.

## 8. Тесты

- Три уровня: **unit** (чистые функции, без I/O), **integration** (PGlite
  in-memory, реальный SQL), **e2e** (Postgres в Docker + реальный сервер).
- Расположение: `src/**/__tests__/*.test.ts`; e2e —
  `apps/*/test/e2e/*.e2e.ts` (отдельный раннер). Одно место, один нейминг.
- Фейки — только внутри тестовых файлов; никаких in-memory репозиториев в `src`.
- `@effect/vitest`: `it.effect` + inline `Effect.provide(layer)`; `TestClock` где
  время. Проверяем конкретные значения, не «не бросило».
- Stryker — конфиг обязателен, если скрипт есть; nightly на доменных модулях.
  Playwright — конфиг обязателен, когда появляется `apps/web`.
- Тестовые файлы не шьются в сборку; лимиты размера для тестов мягче, но файлы
  > 1 000 строк делим по сценариям.

## 9. Линт, формат, хуки, CI

- **Единственная точка линта:** `effect-tsgo oxlint` (ванильный `oxlint` не
  понимает конфиг с Effect-плагином). Формат — `oxfmt`.
- Хуки — lefthook: `pre-commit` (oxlint+oxfmt только staged), `pre-push`
  (`pnpm verify`).
- Команды агента: после правки — `pnpm check:file <path>`; перед пушем —
  `pnpm verify` (= typecheck + lint:effect + test).
- **Политика предупреждений (предложение):** ноль warning'ов в CI. Разрешён
  закрытый allowlist: только `effecttsgo/unstable-api-usage` (Effect 4 помечает
  `HttpApi`/`SqlClient` как unstable — это неизбежно). Всё остальное — error.
  Реализация: `scripts/lint-gate.mjs` (JSON-вывод oxlint → allowlist → exit 1),
  `pnpm lint` = `effect-tsgo oxlint . && node scripts/lint-gate.mjs`.
- **Лимиты (предложение, согласовано с тобой):**

  | Правило | Значение | Статус |
  |---|---|---|
  | `max-lines-per-function` | **80** | error |
  | `max-lines` | 300 (blank/comments skipped) | error |
  | `complexity` | 10 | error |
  | `max-depth` | 3 | error |
  | `max-params` | 3 | error |
  | `max-statements` | 15 | error |
  | `max-nested-callbacks` | 3 | error |
  | `worca/padding-around-multiline-statements` | — | error (fix 12 мест) |
  | `no-explicit-any`, `no-non-null-assertion` | запрещены | error |

- **Пины:** точные версии в `tools/oxlint-plugin/package.json` (сейчас `^`);
  обновления — отдельным PR.
- **CI:** `.github/workflows/ci.yml` MUST запускать `pnpm typecheck`,
  `pnpm lint` (гейт), `pnpm format:check`, `pnpm test`, `pnpm lint:effect`,
  `pnpm build`; Node из `.nvmrc`; lockfile-условие убрать (lockfile есть).
  Sych остаётся advisory (`--models fake`) до реального профиля моделей.

## 10. Импорты и алиасы

- Между пакетами — только имена пакетов `@worca-next/*`; относительные
  `../../packages/...` запрещены.
- `.ts`-расширения в specifier'ах разрешены (`allowImportingTsExtensions`, Node
  strip-types) — это политика, а не случайность.
- Три механизма должны совпадать: pnpm workspaces, `tsconfig.base.json#paths`,
  `vitest.config.ts#resolve.alias`. Новый пакет добавляется во все три.
- `import type` для типов (`verbatimModuleSyntax`); side-effect импортов нет.
- Позже: `@worca-next/contracts/types` subpath + запрет value-импорта в web,
  чтобы Effect-runtime не попал в бандл.

## 11. Нейминг

- Файлы — `kebab-case.ts`; папки-контексты — `kebab-case`.
- Типы/классы — `PascalCase`; функции/эффекты — `camelCase`; константы —
  `UPPER_SNAKE`; ошибки — `XError`; порты — `XPort`; слои — `xLive`.
- БД: `snake_case`; env: `UPPER_SNAKE`; таблицы — множественное число.
- Тесты: `<subject>.test.ts`, сценарии — `<scenario>.e2e.ts`.
- Комментарии и код — **английский**; пользовательские доки/ADR — русский,
  если не решено иначе (§14).

## 12. Документация и ADR

- `docs/standards/` — канон; `research/` — источники, не меняются.
- ADR: `docs/adr/NNNN-kebab.md`, frontmatter `status: accepted|proposed`,
  секции Context / Decision / Consequences / **Enforcement** (точный файл или
  правило, которое реализует). ADR без Enforcement — не accepted.
- README/STATUS/ADR обязаны совпадать с кодом; дрейф — дефект (сейчас есть).
- `CONTEXT.md` — глоссарий домена (run, workflow, step, gate, artifact…).

## 13. Работа агента

- Перед Effect-кодом: прочитать `node_modules/effect/AGENTS.md` (по
  `effect-ts` skill) и при необходимости `node_modules/effect/src`.
- После правки — `pnpm check:file <path>` (только текущий файл).
- Перед пушем — `pnpm verify`; `--no-verify` запрещён.
- Перед PR — sych review (`--models fake` бесплатно); findings — исправить или
  объяснить в PR; gaps — указать.
- Секреты не коммитим; `.env*` и ключи — только через env/`Redacted`.

## 14. Решения (утверждены 2026-11-07)

1. **Warnings:** ноль warning'ов в CI; allowlist ровно один —
   `effecttsgo(unstable-api-usage)` (Effect 4 помечает HttpApi/SqlClient как unstable).
2. **Лимиты:** 80 строк на функцию, 300 на файл, complexity 10, params 3,
   statements 15, depth 3 — все `error`.
3. **Тесты:** колокейтед `src/**/__tests__/*.test.ts`.
4. **Turbo:** внедряем в P3, когда у пакетов появятся build-выходы; до этого
   root-скрипты, а `build` — честный `pnpm -r --if-present build`.
5. **Stryker/Playwright:** зависимости остаются; скрипт/конфиг включаются, когда
   появляется первый реальный target (P3 для Stryker, P6 для Playwright).
6. **Язык:** код, комментарии, коммиты, ADR — английский; пользовательские
   документы и этот стандарт — русский.
7. **Error envelope:** `{ error, message?, code? }` реализован в T1.8:
   `packages/contracts/src/errors.ts` (схема + коды/статусы) и
   `apps/server/src/api/errors.ts` (единый маппинг 400/403/404/409/422/500);
   403/409-продюсеры — в T3.1/T3.2.

## 15. План применения (если утвердишь)

**A. Конфиги/CI — ПРИМЕНЕНО (2026-11-07):**
`lint-gate.mjs` + allowlist; `padding` и лимиты → error; `no-restricted-imports`
для `packages/domain/**`; точные пины в `tools/oxlint-plugin`;
`pnpm lint:effect` в CI; `.nvmrc`; lockfile-условие убрано; `pnpm verify`;
README/ADR/STATUS синхронизированы. Два документированных исключения:
`typescript/prefer-readonly-parameter-types` (off, как в bankai) и
`worca/padding-around-multiline-statements` (off только для диагностических
скриптов `packages/*/scripts/**`).

**B. Контракты и ошибки (1–2 PR):** перенести `Health`/`CreateRunInput` в
contracts; убрать дубли kinds/regex/limits; `RunNotFound` + error-схемы, 404
вместо `null`; envelope; `orDie` только для дефектов.

**C. Данные (1 PR):** `TIMESTAMPTZ`, `TEXT+CHECK`, row-хелпер, applied-set check.

**D. Структура (P3):** `apps/server/src/modules/<context>/{application,
infrastructure,api}`; turbo (если решим); `apps/cli` skeleton; `packages/parity`
skeleton.

