# STACK NOTES — проверенные версии и API

Проверено 2026-11-07 через npm registry (bash `npm` заблокирован песочницей —
кэш `~/.npm` вне workspace) и Context7 MCP (`/websites/effect_website_v4`,
`/effect-ts/effect`).

## Версии (latest на дату)

| Пакет                            | Версия | Примечание                                                                                                              |
| -------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| `typescript`                     | 7.0.2  | нативный компилятор, `tsc` + платформенные бинарники; `next` 7.1.0-dev                                                  |
| `effect`                         | 4.1.2  | монолит: `effect/cli`, `effect/http`, `effect/http-api`, `effect/sql`, `effect/schema`, `effect/workflow`, `effect/rpc` |
| `@effect/platform-node`          | 4.1.2  | peer `effect ^4.1.2`, engines node ≥22.19                                                                               |
| `@effect/sql-pg`                 | 4.1.2  | peer `effect ^4.1.2`                                                                                                    |
| `@effect/vitest`                 | 4.1.2  | peer `effect ^4.1.2`, `vitest >=5 <6`                                                                                   |
| `vitest`                         | 5.1.0  | —                                                                                                                       |
| `react`                          | 19.3.1 | —                                                                                                                       |
| `vite`                           | 8.3.6  | engines `^20.19                                                                                                         |     | >=22.12` |
| `@vitejs/plugin-react`           | 6.2.1  | —                                                                                                                       |
| `tailwindcss`                    | 4.3.5  | shadcn/ui совместим                                                                                                     |
| `oxlint`                         | 1.92.0 | —                                                                                                                       |
| `oxfmt`                          | 0.77.0 | pre-1.0                                                                                                                 |
| `@stryker-mutator/core`          | 10.1.1 | —                                                                                                                       |
| `@stryker-mutator/vitest-runner` | 10.1.1 | peer `vitest >=2`; собран с vitest 4.1.11                                                                               |
| `@playwright/test`               | 1.65.0 | —                                                                                                                       |
| `pg`                             | 8.23.1 | отдельная зависимость не нужна, если `@effect/sql-pg` тянет драйвер сам — проверить при установке                       |

## Effect v4 — подтверждённые API (Context7)

### HTTP API + Node server

```ts
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { NodeHttpServer, NodeHttpServer.layerHttpServices } from "@effect/platform-node"

const Api = HttpApi.make("worca")
// группы и эндпоинты: HttpApiGroup / HttpApiEndpoint (*HttpApi.add*)
// реализация: HttpApiBuilder.group(Api, "runs", ...)
// сборка: HttpApiBuilder.layer(Api) + NodeHttpServer.layer(...)
```

- `HttpApi.make(id)` — данные (группы эндпоинтов, схемы, аннотации).
- `HttpApiBuilder.group` + `HttpApiBuilder.layer` — серверная реализация.
- `@effect/platform-node` `NodeHttpServer.layerHttpServices` — HTTP-платформа,
  ETag, Node-сервисы.

### CLI

```ts
import { Command, Flag, Argument } from "effect/cli";

const cmd = Command.make(
  "runs",
  { json: Flag.Boolean("json").pipe(Flag.withDefault(false)) },
  (cfg) =>
    Effect.gen(function* () {
      /* ... */
    }),
);
yield * Command.run(cmd, { version: "2.0.0" });
// тесты: Command.runWith(cmd, { version })(args) с тестовыми Layer
```

### Postgres

```ts
import { PgClient } from "@effect/sql-pg";
import { PgMigrator } from "@effect/sql-pg";

const DbLive = PgClient.layer({ host, port, database, username, password, maxConnections });
const Migrated = PgMigrator.layer({/* migrations */});
```

- `PgClient` — `SqlClient` + `json()`, `listen()/notify()`, `poolStats`.
- `PgMigrator.layer` — миграции + опциональный `pg_dump`-schema.
- Транзакции через `SqlClient.withTransaction` (эффект-скоуп).

## Несовместимости / решения

| Проблема                        | Решение                                                              |
| ------------------------------- | -------------------------------------------------------------------- |
| `@effect/cli@0.77.2` ≠ Effect 4 | использовать `effect/cli` из core                                    |
| `@effect/platform@0.97.2` — v3  | не ставить; в v4 платформа в `effect` + `@effect/platform-node`      |
| TS7 и type-aware ESLint         | линт — oxlint; типы — `tsc/tsgo --noEmit`; typescript-eslint отложен |
| oxfmt 0.77                      | пин точной версии; fallback Prettier при блокере форматирования      |
| Stryker × vitest 5              | проверить на одном пакете; nightly + incremental                     |

## Установка в P1 (черновик)

```bash
pnpm init
pnpm add effect@4.1.2 @effect/platform-node@4.1.2 @effect/sql-pg@4.1.2
pnpm add -D typescript@7.0.2 vitest@5.1.0 @effect/vitest@4.1.2 \
  @playwright/test@1.65.0 @stryker-mutator/core@10.1.1 \
  @stryker-mutator/vitest-runner@10.1.1 oxlint@1.92.0 oxfmt@0.77.0
```

Примечание: `pnpm i` в этой песочнице упрётся в кэш вне workspace — запускать с
полным доступом или `npm_config_cache=$PWD/.npm-cache PNPM_STORE_DIR=$PWD/.pnpm-store`.
