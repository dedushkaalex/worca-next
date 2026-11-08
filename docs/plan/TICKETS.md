# Ticket backlog — atomic work units

Правило: **один тикет = один worktree = одна ветка = один PR**; исполняется
скиллом `implement-ticket`, ревью — `review-change` (Standards + Spec) и Sych,
мерж — только после зелёного CI и разобранных findings (см. `AGENTS.md`).
Тикет считается готовым, когда:

1. `pnpm verify` зелёный (typecheck + lint-gate + Effect diagnostics + tests).
2. Есть тесты на новое поведение (unit/integration), а для паритета — фикстура
   в `packages/parity` или записанный корпус.
3. Доки обновлены, если тикет меняет правило/контракт.
4. Write scope не пересекается с другим открытым тикетом.
5. Пройдено двухосевое ревью `review-change` (Standards + Spec), findings
   исправлены или объяснены в PR; чекбоксы Evidence в тикете обновлены.

Размеры: **S** ≤ полдня, **M** ≤ 2 дня, **L** дробить дальше. Зависимости — ID
тикетов; `—` значит можно брать сразу.

## Epic 0 — Foundations (готово)

| ID | Тикет | S | Статус |
|---|---|---|---|
| T0.1 | Монорепо, стек, контракты, walking skeleton | M | done |
| T0.2 | Линт/формат/хуки/CI, zero-warning gate | M | done |
| T0.3 | Coding standard + research | M | done |
| T0.4 | Graph differential (V1–V9, 18/18) | S | done |

## Epic 1 — Contracts и домен

**T1.13 — done:** PR #18 (squash `39e2f84`); parity harness contract (issue #7):
строка дифференциала может нести `expected { errors?, warnings? }` — замороженный
code+message (сравниваются code, точный message, payload-поля
nodeId/wireId/portId/wireIds/sessionId и `incomplete`; порядок issues не важен,
`wireIds` — множество, транспортный `level` игнорируется); отсутствие/`null`
`expected` = legacy code-set режим, отсутствующий sink = «ничего не ожидается»;
baseline тоже сверяется с замороженным блоком (дрейф оракула репортится);
компаратор вынесен в `graph-differential-compare.mjs`, contract-self-test —
`graph-differential-compare.selftest.mjs` (**33/33** cases); §7.1 документирует
контракт и proof: **17 строк message-режима** (8 V22 + V15/V19 + V3/V8 T1.11 +
3 V4 script; python-строка остаётся code-set из-за host-probe). Проверено на
main: graph differential **75/75** (17 message + 58 code-set), self-test
**33/33**, script-meta **61/61**, **301 тест / 34 файла**. Закрывает issue #7.

**T1.12 — done:** PR #17 (squash `20cdfc8`); V12 or-homogeneity теперь
считается только по declared-port live wires: невалидный граф (V5) больше не
даёт V12, как в baseline; genuine declared heterogeneity по-прежнему
срабатывает — добавлен validateGraph-level wiring-тест (V5 template → нет V12;
declared heterogeneity → V12); удалён мёртвый knob/guard; новая parity-строка
V12-heterogeneous, graph differential **75/75**. Реальный CI Sych
`deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope`,
findings/gaps none; **297 тестов / 33 файла**. Закрывает остаток issue #6
(V12 invalid-graph edge).

**T1.7 — done:** PR #15; полный контракт script meta v2 в `contracts`
(`ScriptMetaSchema` — normalized-контракт по образцу `AgentMetaSchema`, словари
переиспользованы из `agent-meta`/`graph`, `PlatformValue` — partial map, вложенные
строки сохраняют unknown keys), `normalizeScriptMeta` (baseline-exact: defaults,
best-effort meta и на ошибочных sidecar, baseline-verbatim sentences, warnings),
V4-ветки `configPortsMissing`/`configPortsInvalid`/python `runtimeMissing`
(`v4-rules.ts`, baseline-verbatim). Evidence: script-meta differential **61/61**
корпусных sidecar (errors + warnings + meta, включая error-кейсы; `await` — port-only reserved),
graph differential **73/73** (4 V4 script-строки), `pnpm verify` зелёный,
**294 теста / 33 файла**; schema-тесты — в `packages/contracts/src/__tests__`; probes —
`pnpm parity:script-meta` / `pnpm parity:graph` (локальные гейты). Реальный Sych
`deepseek_flash`: `NoBlockingFindingsInScope`; два раунда ревью-фиксов
(extraFiles-void, partial platform map, array-port message, best-effort meta,
vocabulary reuse, barrel export, nested schemas, probe wiring) — см. PR.

**T1.10 — done:** PR #14 (squash `ebe9414`); project/workspace контракты
(`ProjectDtoSchema`, bounded input schema, `*Error`-суффиксы, code-point длины
в shared schema/политике) + доменные политики/сущность `Project` и `newProject`
(Effect, инъекционные id/clock; без fs/DB/env): fail-closed kind-aware
`workspaceContains` с POSIX/UNC/drive-разделением, Win32 trailing dot/space +
device-path refusal, `//` → UNC vs `///` правило, harmless `.` разрешён,
bidi/format controls запрещены, description дропнут;
`docs/domain/project-policy.md`; реальный CI Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none;
**274 теста / 30 файлов** (измерено на merged main).

**T1.6a — done:** PR #13 (squash `adca40c`); контракт agent meta v2 (core):
`AgentMetaSchema` (key/label/description/placeable/verdict/domain/color/
runnerType/sideEffects/progress/order; порты md/json/void без `any`;
required/loop/expands; input `as` file|answers|fix-review|worktree, `worktree`
только на void; output `when`/`stores`; reserved `await`; ≤8 портов, unique ids)
+ `normalizeAgentMeta` (defaults, unknown keys preserved+warned, errors/warnings;
нормализатор разбит на `agent-meta.ts`/`agent-meta-ports.ts` под 300-line gate);
committed differential probe `agent-meta-differential.mjs` **49/49**; реальный CI
Sych `deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope`,
findings/gaps none; **251 тест / 27 файлов**. Ask-формы (`normalizeAskBlock`)
вынесены в T1.6b.

**T1.9 — done:** PR #12 (squash `ac6ebdf`); lifecycle `RunStatus` (9 состояний:
waiting/starting/working/needs-you/paused/interrupted/done/failed/cancelled;
legacy queued/running ретайрены миграцией 0002: drop-CHECK → rewrite → new
CHECK), типизированный `transitionRun` (Effect, `RunTransitionError`), инварианты:
терминальная неизменяемость, timestamp-monotonic (floor =
`max(updatedAt, startedAt, finishedAt)`), startedAt/finishedAt, backfill;
`RunEvent`/`RunStatus` typed API, `RunDtoSchema` wire DTO, PGlite upgrade-тест
(0001 → seed → 0002, SQLSTATE 23514/23502), `docs/domain/run-lifecycle.md`.
Реальный CI Sych `deepseek_flash`: `NoBlockingFindingsInScope` /
`CompleteForScope`, findings/gaps none (предыдущие ATTENTION-findings
исправлены: migration-order `9aa408b`, восстановленные repository/API
assertions); **236 тестов / 26 файлов**, parity **69/69**.

**T1.11 — done:** PR #11; V8 or-resolution через общий резолвер типов (V8/V12):
валидный `or.out (any) -> md` больше не даёт false-positive V8 (baseline-clean,
включая chained-or); message-parity V3 (пустой `key` + `expected one of`),
V4 (`agent "..." has no v2 ports` для обоих keyed kinds), V7 (суффикс fan-in +
issue на каждый лишний wire), V8 (payload `(from.port -> to.port)`); parity
**69/69** (4 фикстуры в `graph-differential-type-fixtures.mjs`: clean or,
chained or, V8-gated `or resolved json -> md`, V3 empty key);
V4 sidecar-ветки (`configPortsMissing`/`configPortsInvalid`/python
`runtimeMissing`) -> T1.7. Реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none — все
advisory NIT итераций исправлены; локально semantic/lint tool-cache read-only —
CI sych-джоб перезапускает со своим кэшем; **221 тест / 23 файла**. Ветка слита с main
(`51ceee0`, T1.5).

**T1.5 — done:** PR #10 (squash `8451b60`); контракт workflow-шаблона v2:
`GraphTemplate.sessions` (sparse map) + `SessionSettingsSchema` +
`normalizeWorkflowTemplate`/`encodeWorkflowTemplate` (детерминированная
сериализация: undefined дропается, unknown keys и порядок node/wire
сохраняются); round-trip/normalize/reject тесты; contracts-only scope
(domain/parity не тронуты); реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope` (Findings: none, Gaps: none),
1 INFO nit исправлен в `a9c3b21`; CI sych-джоб зелёный; **199 тестов / 21 файл**
(contracts 30). T1.6/T1.7 (полные Schema контрактов) остаются отдельными.

**T1.4c — done:** PR #9 (squash `cf2373f`); V25–V30 (сессии) + V17
session-settings + V31 provider-`secondOpinion` branch портированы, parity
**65/65** per sink на V1–V31; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope` (TEST-INTEGRITY SUPPORTED),
1 INFO NIT (module header) — не блокирует; CI sych-джоб зелёный; **185 тестов /
19 файлов**. Session/role-review фикстуры вынесены в отдельные модули; ветка
слита с main (T1.8/T1.4b), `index.ts` сохраняет оба экспорта.

**T1.4b — done:** PR #5 (squash `f14556b`); V22 (script config:
params/mock/timeout/paramsPort) портирован, parity **46/46** на V1–V24/V31;
реальный Sych `deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope`
(TEST-INTEGRITY SUPPORTED), 2 LOW NIT в комментариях parity-фикстур — не
блокируют; CI sych-джоб зелёный; **134 теста**. V22-фикстуры вынесены в
`packages/parity/scripts/graph-differential-fixtures.mjs` (harness был на
лимите 300 строк).

**T1.4a — done:** PR #4 (squash `5cd1e74`); V19–V21, V23–V24, V31 портированы,
parity **39/39** (V1–V24/V31; V22 — явная фильтр-строка «не реализовано»),
errors/warnings sinks сравниваются раздельно; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`; CI sych-джоб с реальным
профилем зелёный; **124 теста**. V22 и сессии вынесены в T1.4b/T1.4c.

**T1.3 — done:** PR #3 (squash PR merge); V14–V18, warnings/errors sinks как в
baseline, parity **33/33** на V1–V18; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope`; CI sych-джоб зелёный (10м16с); 78 тестов.
V17 session-settings перенесён в T1.4 (sessions).

**T1.2 — done:** PR #2 (squash `d144efa`); V10–V13 портированы, parity
дифференциал **23/23** на V1–V13; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`; CI sych-джоб с реальным
профилем зелёный. Агенты (3 шт.) писали независимые модули, Lead собрал
интеграцию и исправил findings двухосевого ревью.

**T1.1 — done:** PR #1 (squash `12b0e12`); реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope`, `CompleteForScope`; two-axis review findings fixed;
`pnpm verify` + single-source guard green.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T1.1 | Единый источник констант графа (kinds, regex, limits) в `contracts`; удалить дубли | — | S · **done (PR #1)** |
| T1.2 | Домен: правила V10–V13 (бюджеты циклов, blocking source) + фикстуры дифференциала | T1.1 | M · **done (PR #2)** |
| T1.3 | Домен: V14–V18 (expands, reachability, awaitAll, unknown config, double-fire) + фикстуры | T1.2 | M · **done (PR #3)** |
| T1.4a | Домен: V19–V21 (терминалы/структура), V23–V24 (agent config, onExhausted), V31 (roleReview shape) + фикстуры | T1.3 | M · **done (PR #4)** |
| T1.4b | Домен: V22 (script config: params/mock/timeout/paramsPort) + фикстуры | T1.4a | M · **done (PR #5)** |
| T1.4c | Сессии: V25–V30 + V17 session-settings + V31 provider-`secondOpinion` branch + фикстуры | T1.4b | L · **done (PR #9)** |
| T1.5 | Контракт workflow-шаблона v2: сериализация, normalize, round-trip тесты | T1.1 | S · **done (PR #10)** |
| T1.6a | Контракт agent meta v2: порты/identity + нормализатор + валидация | T1.1 | M · **done (PR #13)** |
| T1.6b | Контракт agent meta: ask-формы (`normalizeAskBlock`) + лимиты | T1.6a | M |
| T1.7 | Контракт script meta v2 (ports/params/runtime), `normalizeScriptMeta` + V4 sidecar-ветки | T1.1 | S · **done (PR #15)** |
| T1.8 | Error envelope `{error,message?,code?}`: `ApiError` в contracts, маппинг 400/403/404/409 | — | M · **done (PR #8); 403/409 producers → T3.1/T3.2** |
| T1.9 | Run domain: переходы статусов, инварианты, тесты | T1.8 | S · **done (PR #12)** |
| T1.10 | Project/workspace контракты + доменные политики | T1.1 | M · **done (PR #14)** |
| T1.11 | Валидатор: V8 or-resolution через общий резолвер типов (V8/V12) + message-parity V3/V4/V7/V8 (issue #6) + фикстуры | T1.4c | M · **done (PR #11)** |
| T1.12 | Валидатор: V12 or-homogeneity только на declared-port live wires (issue #6 residual) + фикстуры | T1.11 | S · **done (PR #17)** |
| T1.13 | Parity: опциональный `expected` code+message на строку дифференциала (issue #7) + самопроверка компаратора | T1.11 | S · **done (PR #18)** |

## Epic 2 — Данные (PGlite + Postgres)

**T2.5 — done:** PR #19; `packages/db/src/rows.ts` — `requireRow` (типизированный
`RowNotFoundError`), `columnList` для SELECT и `sql.insert(record)` для INSERT
(columns+values из одного источника `RUN_FIELDS`, exhaustive `valueOf`;
timestamp-проекции — из `RUN_TIMESTAMP_COLUMNS`; by-name alignment test читает
raw row по именам из `RUN_FIELDS`), `sqlStateOf`/`mapSqlError` для
`23505`/`23502`/`23514`/`23503` + `ConnectionFailureError` (SQLSTATE class 08) и
`UnexpectedSqlError` (код/сообщение сохранены, driver message — через
`cause.message`; code-less `ConstraintError` намеренно не выдаётся за CHECK);
`runs-repository` переведён без изменения SQL/порядка, ошибки теперь
`MappedSqlError`; тесты unit + PGlite (duplicate/CHECK/NOT NULL + real 22012);
спекулятивные экспорты убраны; док — `docs/db/persistence-helpers.md`.
Review-MUSTs и LOW NIT (derive `ROW_COLUMNS`/alignment-теста из `RUN_FIELDS`)
закрыты на финальном head `3b8e817`; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none;
`pnpm verify` зелёный, **315 тестов / 35 файлов**.

**T2.1 — done:** PR #16; схема `runs` финализирована: миграция
`0003_runs_indexes` (`runs_status_created_at_idx` = `(status, created_at)` для
list по статусу, `runs_created_at_idx` = `(created_at)` для глобального
newest-first; других индексов нет — нет query path), CHECK 1:1 с 9 статусами
контракта (тест парсит `pg_get_constraintdef`), все timestamps `TIMESTAMPTZ`,
`updated_at NOT NULL`; fresh 0001→0003 + upgrade-from-0002 тесты, `pg_indexes`
и CHECK/23502-отказы; схема — `docs/db/runs-schema.md`. Реальный Sych
`deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope` (1 INFO nit
исправлен); `pnpm verify` зелёный, **297 тестов / 34 файла**.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T2.1 | Схема `runs`: индексы, `TIMESTAMPTZ`, `CHECK` (финализировать) | T0.4 | S · **done (PR #16)** |
| T2.2 | Схема `projects` + `project_config` + репозиторий | T2.1 | M |
| T2.3 | Схема `workflows` + nodes/wires (JSONB) + репозиторий | T2.2 | M |
| T2.4 | Схема `pipeline_steps`/`artifacts` + репозиторий | T2.3 | M |
| T2.5 | Row-хелперы: `requireRow`, `columnList`, SQLSTATE→ошибка | T2.1 | S · **done (PR #19)** |
| T2.6 | Applied-set check миграций (fail-closed) + тест | T2.5 | S |
| T2.7 | Один тест-сьют репозиториев на PGlite и Postgres (docker) | T2.4 | M |

## Epic 3 — HTTP API

**T3.1 — done:** PR #21; фундамент API: контракт `InstanceIdentity` +
`GET /api/identity` (instanceId брендирован общим `OPAQUE_ID_PATTERN`, стабилен
на процесс), request-id middleware (эхо без trim / минт / 400 на битый id,
заголовок на каждом ответе включая 500-дефект, `RequestId`+`RequestStartedAt`
в контексте), структурные Effect-логи `http.request`/`http.error`
(метод/путь/статус/длительность/request-id; `errorCode` из конверта; без
внутренностей), конверт T1.8 без изменений; один composition root
`ApiFoundationLayer`; тесты echo/mint/reject, identity, поля логов через
capture-logger, конверт; док — `docs/api/FOUNDATION.md`. Двухосевое
self-review (review-change, 2 субагента) — findings закрыты; реальный Sych
`deepseek_flash` и CI Sych — см. PR #21; `pnpm verify` зелёный,
**327 тестов / 37 файлов**.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T1.1 | Единый источник констант графа (kinds, regex, limits) в `contracts`; удалить дубли | — | S · **done (PR #1)** |
| T1.2 | Домен: правила V10–V13 (бюджеты циклов, blocking source) + фикстуры дифференциала | T1.1 | M · **done (PR #2)** |
| T1.3 | Домен: V14–V18 (expands, reachability, awaitAll, unknown config, double-fire) + фикстуры | T1.2 | M · **done (PR #3)** |
| T1.4a | Домен: V19–V21 (терминалы/структура), V23–V24 (agent config, onExhausted), V31 (roleReview shape) + фикстуры | T1.3 | M · **done (PR #4)** |
| T1.4b | Домен: V22 (script config: params/mock/timeout/paramsPort) + фикстуры | T1.4a | M · **done (PR #5)** |
| T1.4c | Сессии: V25–V30 + V17 session-settings + V31 provider-`secondOpinion` branch + фикстуры | T1.4b | L · **done (PR #9)** |
| T1.5 | Контракт workflow-шаблона v2: сериализация, normalize, round-trip тесты | T1.1 | S · **done (PR #10)** |
| T1.6a | Контракт agent meta v2: порты/identity + нормализатор + валидация | T1.1 | M · **done (PR #13)** |
| T1.6b | Контракт agent meta: ask-формы (`normalizeAskBlock`) + лимиты | T1.6a | M |
| T1.7 | Контракт script meta v2 (ports/params/runtime), `normalizeScriptMeta` + V4 sidecar-ветки | T1.1 | S · **done (PR #15)** |
| T1.8 | Error envelope `{error,message?,code?}`: `ApiError` в contracts, маппинг 400/403/404/409 | — | M · **done (PR #8); 403/409 producers → T3.1/T3.2** |
| T1.9 | Run domain: переходы статусов, инварианты, тесты | T1.8 | S · **done (PR #12)** |
| T1.10 | Project/workspace контракты + доменные политики | T1.1 | M · **done (PR #14)** |
| T1.11 | Валидатор: V8 or-resolution через общий резолвер типов (V8/V12) + message-parity V3/V4/V7/V8 (issue #6) + фикстуры | T1.4c | M · **done (PR #11)** |
| T1.12 | Валидатор: V12 or-homogeneity только на declared-port live wires (issue #6 residual) + фикстуры | T1.11 | S · **done (PR #17)** |
| T1.13 | Parity: опциональный `expected` code+message на строку дифференциала (issue #7) + самопроверка компаратора | T1.11 | S · **done (PR #18)** |

## Epic 2 — Данные (PGlite + Postgres)

**T2.5 — done:** PR #19; `packages/db/src/rows.ts` — `requireRow` (типизированный
`RowNotFoundError`), `columnList` для SELECT и `sql.insert(record)` для INSERT
(columns+values из одного источника `RUN_FIELDS`, exhaustive `valueOf`;
timestamp-проекции — из `RUN_TIMESTAMP_COLUMNS`; by-name alignment test читает
raw row по именам из `RUN_FIELDS`), `sqlStateOf`/`mapSqlError` для
`23505`/`23502`/`23514`/`23503` + `ConnectionFailureError` (SQLSTATE class 08) и
`UnexpectedSqlError` (код/сообщение сохранены, driver message — через
`cause.message`; code-less `ConstraintError` намеренно не выдаётся за CHECK);
`runs-repository` переведён без изменения SQL/порядка, ошибки теперь
`MappedSqlError`; тесты unit + PGlite (duplicate/CHECK/NOT NULL + real 22012);
спекулятивные экспорты убраны; док — `docs/db/persistence-helpers.md`.
Review-MUSTs и LOW NIT (derive `ROW_COLUMNS`/alignment-теста из `RUN_FIELDS`)
закрыты на финальном head `3b8e817`; реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none;
`pnpm verify` зелёный, **315 тестов / 35 файлов**.

**T2.1 — done:** PR #16; схема `runs` финализирована: миграция
`0003_runs_indexes` (`runs_status_created_at_idx` = `(status, created_at)` для
list по статусу, `runs_created_at_idx` = `(created_at)` для глобального
newest-first; других индексов нет — нет query path), CHECK 1:1 с 9 статусами
контракта (тест парсит `pg_get_constraintdef`), все timestamps `TIMESTAMPTZ`,
`updated_at NOT NULL`; fresh 0001→0003 + upgrade-from-0002 тесты, `pg_indexes`
и CHECK/23502-отказы; схема — `docs/db/runs-schema.md`. Реальный Sych
`deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope` (1 INFO nit
исправлен); `pnpm verify` зелёный, **297 тестов / 34 файла**.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T2.1 | Схема `runs`: индексы, `TIMESTAMPTZ`, `CHECK` (финализировать) | T0.4 | S · **done (PR #16)** |
| T2.2 | Схема `projects` + `project_config` + репозиторий | T2.1 | M |
| T2.3 | Схема `workflows` + nodes/wires (JSONB) + репозиторий | T2.2 | M |
| T2.4 | Схема `pipeline_steps`/`artifacts` + репозиторий | T2.3 | M |
| T2.5 | Row-хелперы: `requireRow`, `columnList`, SQLSTATE→ошибка | T2.1 | S · **done (PR #19)** |
| T2.6 | Applied-set check миграций (fail-closed) + тест | T2.5 | S |
| T2.7 | Один тест-сьют репозиториев на PGlite и Postgres (docker) | T2.4 | M |

## Epic 3 — HTTP API

**T3.1 — in progress:** фундамент API: контракт `InstanceIdentity` +
`GET /api/identity`, request-id middleware (эхо/минт/400 на битый id, заголовок
на каждом ответе, `RequestId` в контексте), структурные Effect-логи
`http.request`/`http.error` (метод/путь/статус/длительность/request-id, код
конверта для ошибок, без внутренностей), конверт T1.8 без изменений; тесты
echo/mint/reject, identity, поля логов через capture-logger, консистентность
конверта; док — `docs/api/FOUNDATION.md`.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T3.1 | API-фундамент: instance token/identity, request-id, логирование, envelope | T1.8 | M · **done (PR #21)** |
| T3.2 | Runs endpoints: create/get/list/cancel + 404/409 + тесты | T3.1, T2.1 | M |
| T3.3 | Projects endpoints + тесты | T3.2, T2.2 | M |
| T3.4 | Workflows endpoints (CRUD графа, validate 422) + тесты | T3.2, T2.3 | M |
| T3.5 | WS live-events: контракт событий + replay-тесты | T3.2 | M |
| T3.6 | OpenAPI + Scalar docs, генерация клиента | T3.4 | S |
| T3.7 | HTTP parity replay: записанный корпус baseline → сравнение | T3.5 | L |

## Epic 4 — CLI

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T4.1 | CLI skeleton: `effect/cli`, version/help, коды выхода 0/1/2/3 | T1.8 | S |
| T4.2 | `worca runs|logs|stop|pause|resume` + `--json` | T4.1, T3.2 | M |
| T4.3 | `worca run` (mock) + `--workflow/--engine/--guardrails` | T4.2 | M |
| T4.4 | `worca schedule` + `--at/--every/--after` | T4.3 | M |
| T4.5 | CLI golden-тесты: stdout JSON, exit codes, side effects | T4.4 | M |
| T4.6 | CLI parity-корпус baseline → сравнение | T4.5 | M |

## Epic 5 — Движки и guardrails

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T5.1 | Интерфейс engine adapter + mock (детерминированный) | T1.9 | M |
| T5.2 | Claude adapter: spawn, stream-события, resume сессии | T5.1 | L |
| T5.3 | Guardrails compiler: Permissive/Normal/Strict → deny/env | T5.1 | M |
| T5.4 | Codex/Copilot/Cursor адаптеры + capability-матрица | T5.2 | L |

## Epic 6 — UI

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T6.1 | React/Vite shell, роутинг, дизайн-токены, shadcn | T3.6 | M |
| T6.2 | Runs list + run page (overview/diff) | T6.1, T3.2 | M |
| T6.3 | New run form (workflow, engine, guardrails) | T6.2, T3.4 | M |
| T6.4 | Workflow editor (canvas, library) | T6.3 | L |
| T6.5 | Chat (home, run cards, commands) | T6.2 | L |
| T6.6 | Settings: guardrails/models/MCP | T6.1 | M |
| T6.7 | Playwright visual parity по маршрутам | T6.2–T6.6 | L |

## Epic 7 — Cutover

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T7.1 | Shadow-режим и feature flags | T3.7, T4.6 | M |
| T7.2 | Docker/релиз 2.0, миграция документации | T7.1 | M |
| T7.3 | Финальный VERIFICATION + sign-off | T6.7, T7.2 | M |

## Порядок исполнения

`T1.1 → T1.2 → T1.3 → T1.4` (домен графа, паритет),
параллельно `T2.1 → T2.2 → T2.3`, затем `T3.2`, `T4.1 → T4.2`, `T5.1`.
UI стартует после стабильного API (`T3.6`).

## Шаблон тикета (GitHub Issue)

```md
### Scope
<пакеты/файлы>

### Acceptance criteria
- [ ] поведение X
- [ ] тест Y
- [ ] parity-фикстура Z (если применимо)

### Evidence
- [ ] `pnpm verify` зелёный
- [ ] `review-change` (Standards + Spec), findings разобраны
- [ ] Sych verdict и gaps в PR
- [ ] parity-фикстура/корпус (если применимо)

### Deps / write scope
Deps: T…; Scope: packages/…
```
