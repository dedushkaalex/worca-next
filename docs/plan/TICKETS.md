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

## Продуктовые документы (M1 — первый пользовательский срез)

- [runs-experience.md](../product/runs-experience.md) — jobs-to-be-done, экраны Runs
  list/detail/new, acceptance criteria, карта полей контрактов и явные gaps.
- [cli-journey.md](../product/cli-journey.md) — `worca run`, `worca runs list|show`,
  `worca graph validate`: флаги, вывод, коды выхода, `--json`.
- [priorities.md](../product/priorities.md) — порядок Epic 3–6 до M1, риски, non-goals,
  предложенные атомарные тикеты (T3.8, T3.9, T4.7, T6.2a/b, T6.3a, T6.8).
- [definition-of-done.md](../product/definition-of-done.md) — product-DoD тикета
  (acceptance, a11y, состояния, docs, parity).

Тикет с пользовательской поверхностью закрывается по `definition-of-done.md`; его
acceptance criteria включают применимые пункты из `runs-experience.md` /
`cli-journey.md`.

## Epic 0 — Foundations (готово)

| ID | Тикет | S | Статус |
|---|---|---|---|
| T0.1 | Монорепо, стек, контракты, walking skeleton | M | done |
| T0.2 | Линт/формат/хуки/CI, zero-warning gate | M | done |
| T0.3 | Coding standard + research | M | done |
| T0.4 | Graph differential (V1–V9, 18/18) | S | done |

## Epic 1 — Contracts и домен

**T1.6b — done:** PR #20 (squash `2dc3cc2`); ask-формы: `packages/contracts/src/forms.ts`
(`AskFormsSchema`, `FormDef`, `ASK_LIMITS` — formsPerAgent/askBlockBytes/
maxJsonDepth, single-sourced; unknown nested keys preserved), `normalizeAskBlock`
(baseline-exact: `{forms, dropped}` с per-form `{id, reason}`, никогда не бросает,
baseline-verbatim reason strings/order) интегрирован в `normalizeAgentMeta`
(`ask` нормализуется, dropped → warnings); committed agent-meta differential probe
с ask-фикстурами — **67/67**; реальный CI Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none;
`pnpm verify` зелёный, **343 теста / 36 файлов**; merge-гейт — ветка включала
main `6799d77`. **Follow-up:** accepted BE-advisor note — `PositiveIntSchema`
теперь принимает любой integer как baseline (например `1e21`), исправлено в
follow-up PR #24 (squash `583cf20`; parity probe **69/69**, unit + contract-decode
тесты, итог main — **344 теста / 36 файлов**).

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

**T3.4 — done (PR #37, squash `9227973`, final head `ee25ab0`):** `WorkflowsApi` — create/list под проектом,
get/patch/delete по id + `POST /api/workflows/validate`; контракты `WorkflowId`/
`WorkflowDto`/`WorkflowIssuesEnvelope`/issue-shape; `validateGraph` (V1–V31) до
записи, 422 с `issues[]` (`GRAPH_SHAPE` для contract-decode), CAS PATCH по
`expectedUpdatedAt` (409 stale), 409 duplicate `(project,name)`, идемпотентный
DELETE, docs `docs/api/WORKFLOWS.md`. `pnpm verify` зелёный (root 497, CLI 26,
web 73); V10 покрыт через ports-регистр seam (`workflows-v10.test.ts`), HTTP-путь
включит V4-подобные правила с engine registry (T5.x). ARM review: PR #37.
Merge-гейт — ветка включала main `85589ed`; CI на финальном head: checks 2m16s,
web-e2e 1m1s; Sych `deepseek_flash` — `NoBlockingFindingsInScope` /
`CompleteForScope` (3 LOW NIT: дублирующийся `workflowsMemoryRuntime` provider в
четырёх test-pipe, `safeMessage` может превысить документированный 240-символьный
bound, комментарий `UpdateWorkflowInputSchema` про «at least one field» не
соответствует схеме — non-blocking polish). Тесты: **497 / 58** (root).

**T2.4 — done (PR #38, squash `24951f2`, final head `f5c0d69`):** миграция `0007_pipeline_steps_artifacts` —
`pipeline_steps` (run FK cascade, node_execution_id, state, attempt,
available_at, lease_owner/until для T5.1b-2, unique (run_id,node_execution_id),
ready-scan + run-order индексы) и `artifacts` (метаданные файлов: kind/media/
byte_size/sha256/storage_ref — внешний указатель, не блоб; index (run_id,
created_at)); репозитории на T2.5-хелперах (SQL+memory ordering, FK/unique
маппинг), fresh 0001→0007 + upgrade 0006→0007, docs `docs/db/steps-artifacts.md`.
`pnpm verify` зелёный (root + CLI + web). ARM review: PR #38. Merge-гейт — ветка включала main `665c7fd`.
MEDIUM DEFECT из Sych (memory `StepsRepository` дубликаты: `return yield* duplicateError(...)` вместо
`Effect.fail`) исправлен и подтверждён; финальный Sych — `NoBlockingFindingsInScope` /
`CompleteForScope` (1 INFO NIT: runless-fixture name говорит про null node, а не missing run —
follow-up polish). CI на финальном head: checks 1m56s, web-e2e 1m4s. Тесты: root **532 / 66**.
NIT `stepDraft`/`artifactDraft` из предыдущей итерации закрыты в fix-коммите.

**T2.7 — review (PR #45):** аудит PGlite↔Postgres + opt-in harness. Две реальные
дивергенции найдены и исправлены: (1) JSONB-объект нельзя биндить в @effect/sql-pg
(`Cannot infer a PostgreSQL type for [object Object]`) — workflows insert/update/CAS
пишут canonical JSON текстом с явным `::jsonb`; (2) `artifacts.byte_size` BIGINT в
Postgres приходит JS `bigint` — row-схема принимает number/string/bigint и
нормализует в number. `dbLiveForTests()` переключает те же сьюты на реальный
Postgres при `WORCA_POSTGRES_URL` (+ per-suite TRUNCATE, `--no-file-parallelism`);
`postgres-harness.test.ts` (skip by default) пиннит SQLSTATE/constraint mapping и
`FOR UPDATE SKIP LOCKED`; docker one-liner в `docs/db/dual-db.md`; `pnpm
test:db:postgres`. Проверено: 18 файлов / 88 тестов на PostgreSQL 16; PGlite-путь
не изменён.

**T5.5b — review (PR #48):** v0 agent registry (`packages/execution/src/agent-registry.ts`
— seed/`WORCA_AGENTS_DIR` loader, `AgentMeta`/`ScriptMeta` ports, typed load errors,
memory layer) + единая таблица flow-портов `packages/domain/src/graph/flow-ports.ts`
(oracle-паритет task/end/gates; расхождение с упрощённой формулировкой спеки —
`end`/gate-типы — зафиксировано в docs) + `portsFnForGraph` в server workflow
validation: create/PATCH/validate теперь исполняют V4/V5/V12, неизвестный agent key
→ структурный 422 V4; пустой реестр без `WORCA_AGENTS_DIR` — осознанный preflight.
Тесты: flow-ports parity, registry load/lookup/ports, route 201/422, parity
`inspectGraph` ↔ `validateGraph`; docs `docs/domain/agent-registry.md` +
`docs/api/WORKFLOWS.md`. `pnpm verify` зелёный. ARM review: PR #48.

**T5.5a — review (PR #52):** workflow-run activation. Контракты: `CreateRunInput.workflowId/projectId`,
`RunDto.workflowId/projectId/graphSnapshotHash/engine`, `StepDto`, расширенный словарь
`run_events` (+payload-схемы step/artifact/approval/loop/warning). Миграция **0009_workflow_runs**
(0008 занят T5.1b-2 outbox): `runs.project_id/workflow_id/graph_snapshot/workdir_path` (без FK,
D-M2-7), `pipeline_steps.cycle` + state `cancelled`, `artifacts.attempt` (D-M2-6). Create с
`workflowId`: registry-aware `validateGraph` (V4/V5/V10/V12) + M2.0 preflight (script/sessions/
roleReview/ask/expands → 422 `UNSUPPORTED_FEATURE`), frozen canonical snapshot+sha256 в одной
транзакции с outbox-командой; snapshot неизменяем. `GET /api/runs/:id/steps` read-only.
Тесты: свежая 0001→0009 и upgrade 0008→0009 (существующие run/steps/artifacts сохранены),
snapshot/hash immutability, route 201/422/404, steps 200/404/[], prompt-only без изменений,
wire round-trips. `pnpm verify` зелёный. ARM review: PR #52.

**T5.5c — review (PR #54):** executor v1. `packages/execution/src/workflow-executor.ts`
(`WorkflowExecutor.run/cancel/pause/resume`) + pure modules `workflow/{scheduler,prompt,
agent-session,node-runner,lifecycle,store}.ts`; `InProcessExecutionBackend` branches
snapshot runs to the executor (prompt-only stays M1); `ExecutionLive` wires the real
layer, tests use `WorkflowExecutor.disabledLayer`; engine router merges per-node
`EngineRequest.config` over the per-run OMP config; `sessionKey` lets adapters keep
one live session per node (OMP/mock abort by run prefix). Steps materialised for all
nodes per §5.2, outcome-block routing + `when`/verdict + or/and/combine gates,
fail/cancel/pause, concurrency (`WORCA_EXECUTOR_MAX_PARALLEL`), restart replay from
`run_events`, warning codes `QUIESCED_WITHOUT_END`/`STEP_FAILED`/`UNSUPPORTED_GRAPH`/`EXECUTOR_CRASHED`. Tests: scheduler
7 unit cases, fake-engine 3-node E2E to done + steps/events/artifacts/prompts, missing
outcome, cancel, pause seam, bounded parallelism (5 executor tests). `pnpm verify`
green: 692 passed / 2 skipped + 68 CLI + 136 web. Deferred: loops/gates/approval,
OMP restore, artifact API (T5.5d/e).

**T5.5e — review (PR #57):** local-FS `ArtifactStore` в `packages/execution`:
корень `WORCA_STORE_DIR` (default `~/.worca/store`), relative `storage_ref`,
atomic temp+rename, sha256/byte_size, отказ traversal/absolute, memory-реализация
для тестов. Layout: `runs/<runId>/task.md`, `runs/<runId>/diff.patch` (только git
worktree с baseRef из T5.6 marker; copy-mode — без diff), `runs/<runId>/nodes/
<nodeExecutionId>/<attempt>/{<port>.<md|json|txt>,verdict.json,stdout.log,session.json}`;
`stdout.log`/`diff.patch` bounded 2 MiB с маркером; session ref — JSON-метаданные,
OMP-файл не копируется. Executor пишет rows с `kind/mediaType/byteSize/sha256/
attempt` и relative ref; API `GET /api/runs/:id/artifacts` (newest-first, без
storageRef) + `/:artifactId/content` (Content-Type/Content-Disposition/
X-Worca-Sha256, 404 unknown/foreign run-artifact), OpenAPI frozen surface обновлён.
Тесты: store (atomic/digest/traversal/bounded log/memory/diff) + fake-OMP E2E
(task/output/log/session rows, relative refs, readable bytes) + API 200/404/headers.
CLI не добавлен: в frozen M1 таблице команд артефактов нет (gap в docs/domain/
artifacts.md). `pnpm verify` зелёный; `docs/domain/artifacts.md` + contract §9 +
RUNS.md.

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
| T1.6b | Контракт agent meta: ask-формы (`normalizeAskBlock`) + лимиты | T1.6a | M · **done (PR #20)** |
| T1.7 | Контракт script meta v2 (ports/params/runtime), `normalizeScriptMeta` + V4 sidecar-ветки | T1.1 | S · **done (PR #15)** |
| T1.8 | Error envelope `{error,message?,code?}`: `ApiError` в contracts, маппинг 400/403/404/409 | — | M · **done (PR #8); 403/409 producers → T3.1/T3.2** |
| T1.9 | Run domain: переходы статусов, инварианты, тесты | T1.8 | S · **done (PR #12)** |
| T1.10 | Project/workspace контракты + доменные политики | T1.1 | M · **done (PR #14)** |
| T1.11 | Валидатор: V8 or-resolution через общий резолвер типов (V8/V12) + message-parity V3/V4/V7/V8 (issue #6) + фикстуры | T1.4c | M · **done (PR #11)** |
| T1.12 | Валидатор: V12 or-homogeneity только на declared-port live wires (issue #6 residual) + фикстуры | T1.11 | S · **done (PR #17)** |
| T1.13 | Parity: опциональный `expected` code+message на строку дифференциала (issue #7) + самопроверка компаратора | T1.11 | S · **done (PR #18)** |

## Epic 2 — Данные (PGlite + Postgres)

**T2.3 — done (PR #30, squash `fd04934`, final head `5d6e80c`):** миграция `0005_create_workflows` — UUID PK,
`project_id` FK→`projects` `ON DELETE CASCADE`, `name`, канонический
`GraphTemplate` в JSONB, `created_at`/`updated_at TIMESTAMPTZ`, `UNIQUE
 (project_id, name)`, индекс `(project_id, created_at, id)` для списка;
`WorkflowsRepository` (insert/findById/listByProject/update/delete) через
хелперы T2.5: валидация графа контрактом (типизированный
`InvalidWorkflowInputError`), FK `23503`, unique `23505`, row-decode →
`UnexpectedSqlError`, `Option` для отсутствия, `RowNotFoundError` на update,
идемпотентный delete; тесты fresh/upgrade миграций, real-graph round-trip,
констрейнты, ordering SQL+memory; док — `docs/db/workflows-schema.md`.
Двухосевые review + BE-advisors закрыли: валидацию `name` на записи
(`InvalidWorkflowInputError.kind`), паритет памяти в `update` (identity-колонки
не меняются, уникальность по сохранённому проекту), канонический граф на чтении
обоих слоёв, `CHECK (name <> '')` и `CHECK (updated_at >= created_at)`,
тесты memory-контракта; follow-up: `WorkflowId` → contracts и семантический
`validateGraph`/CAS — в T3.4 (TICKETS выше). После main-merge (`ea4ed19`) CI на
финальном head: checks 1m37s, web-e2e 58s; Sych `deepseek_flash` —
`NEEDS_EVIDENCE` / `PARTIAL` (gap только tool `MODEL_UNKNOWN` /
`RETRIES_EXHAUSTED`, **Findings: none**); `pnpm verify` зелёный, **443 теста /
50 файлов**. Two-axis + BE-advisors (3/3) закрыты.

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

**T2.2 — done:** миграция `0004_create_projects` — UUID PK, UNIQUE
`workspace_path` (identity anchor; уникальность name — продуктовое решение
T3.3), `(created_at, id)` индекс под list-контракт `created_at DESC, id DESC`,
NOT NULL bookends; `projects-row.ts` — contract `ProjectNameSchema`/
`WorkspacePathSchema` + explicit timestamp tuple; `projects-repository.ts` —
insert/findById/list/delete на общих SQL-хелперах rows.ts
(`mapSqlError`/`columnList`/`requireRow` — из T2.5; `selectColumnsOf`/
`insertRecordOf`/`decodeRowEffect` добавлены этим PR и переиспользованы runs), stored-form decode через
domain policy, `Option` для missing, SQL+memory ordering, memory duplicate id →
`UniqueViolationError` (`projects_pkey`); тесты fresh 0001→0004 и upgrade
0003→0004, 23505/23502/22P02; схема — `docs/db/projects-schema.md`.
`project_config` не потерян: вынесен отдельным проходом (CONTRACTS.md:159 —
«Схема `settings.json` / `project_config` — отдельный проход»), T2.2 закрывает
только `projects`.
PR #25 (squash `843ccd1`, финальный head `d1ffdb8`, merge-гейт — ветка включала
main `b25c0f7`); CI Sych `deepseek_flash`: ранние итерации —
`NoBlockingFindingsInScope` / `CompleteForScope`; финальный прогон после
main-merge — `NEEDS_EVIDENCE` / `PARTIAL` (gap только tool `MODEL_UNKNOWN`) +
1 LOW IMPROVEMENT (`id::text COLLATE "C"` tie-break не позволяет `(created_at, id)`
индексу дать полный порядок — кандидат follow-up polish, не блокирует);
`pnpm verify` зелёный: **367 тестов / 39 файлов** (root suite; web-тесты отдельно).

**T2.1 — done:** PR #16; схема `runs` финализирована: миграция
`0003_runs_indexes` (`runs_status_created_at_idx` = `(status, created_at)` для
list по статусу, `runs_created_at_idx` = `(created_at)` для глобального
newest-first; других индексов нет — нет query path), CHECK 1:1 с 9 статусами
контракта (тест парсит `pg_get_constraintdef`), все timestamps `TIMESTAMPTZ`,
`updated_at NOT NULL`; fresh 0001→0003 + upgrade-from-0002 тесты, `pg_indexes`
и CHECK/23502-отказы; схема — `docs/db/runs-schema.md`. Реальный Sych
`deepseek_flash`: `NoBlockingFindingsInScope` / `CompleteForScope` (1 INFO nit
исправлен); `pnpm verify` зелёный, **297 тестов / 34 файла**.

**T2.6 — done (PR #32):** fail-closed applied-set pre-flight — канонический
`MIGRATION_IDS` (single source из `migrations`, сверяется с loader'ом мигратора),
чистый `planAppliedSet` по правилу «applied = точный префикс канона» с типизированным
`MigrationSetError{reason, expected, applied}` (unknown-id/gap/duplicate/out-of-order),
`checkAppliedSet` читает реальную tracking-таблицу мигратора (quoted-identifier probe,
как у апстрима) ДО мигратора: расхождение валит старт, мигратор не запускается.
PGlite-тесты: fresh, migrated, unknown row, deleted middle row, custom/mixed-case
`table:`, startup-композиция с проверкой типизированного `gap`; дока —
`docs/db/migrations.md`. Реальный Sych `deepseek_flash`:
`NoBlockingFindingsInScope` / `CompleteForScope` (1 INFO-нит по списку тестов в доке
исправлен); `pnpm verify` зелёный: **470 тестов / 52 файла** (+ CLI 26, web 32).
Squash `0699e9f`, финальный head `5a17f41`; merge-гейт — ветка включала main
`3c41bf8`; CI на финальном head: checks 1m22s, web-e2e 50s; Sych `deepseek_flash` —
`NoBlockingFindingsInScope` / `CompleteForScope`, findings/gaps none.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T2.1 | Схема `runs`: индексы, `TIMESTAMPTZ`, `CHECK` (финализировать) | T0.4 | S · **done (PR #16)** |
| T2.2 | Схема `projects` + репозиторий (`project_config` — отдельным проходом, CONTRACTS.md:159); схема — `docs/db/projects-schema.md` | T2.1 | M · **done (PR #25)** |
| T2.3 | Схема `workflows` + nodes/wires (JSONB) + репозиторий | T2.2 | M · **done (PR #30)** |
| T2.4 | Схема `pipeline_steps`/`artifacts` + репозиторий | T2.3 | M · **done (PR #38)** |
| T2.5 | Row-хелперы: `requireRow`, `columnList`, SQLSTATE→ошибка | T2.1 | S · **done (PR #19)** |
| T2.6 | Applied-set check миграций (fail-closed) + тест | T2.5 | S · **done (PR #32)** |
| T2.7 | Один тест-сьют репозиториев на PGlite и Postgres (docker) | T2.4 | M · **review (PR #45)** |

**T2.7 — done (PR #45, squash `599a8f9`):** dual-DB audit + opt-in real-Postgres
harness; два реальных PG-бага найдены и исправлены (JSONB-параметры только как
`TEXT::jsonb`, BIGINT int8 → JS bigint нормализация), 88 тестов на PostgreSQL 16,
`WORCA_POSTGRES_URL`/`pnpm test:db:postgres` (skip by default), docs
`docs/db/dual-db.md`; PGlite-путь без изменений.

## Epic 3 — HTTP API

**T3.1 — done:** PR #21 (squash `a3221b8`); фундамент API: контракт `InstanceIdentity` +
`GET /api/identity` (instanceId брендирован общим `OPAQUE_ID_PATTERN`, стабилен
на процесс), request-id middleware (эхо без trim / минт / 400 на битый id,
заголовок на каждом ответе включая 500-дефект, `RequestId`+`RequestStartedAt`
в контексте), структурные Effect-логи `http.request`/`http.error`
(метод/путь/статус/длительность/request-id; `errorCode` из конверта; без
внутренностей), конверт T1.8 без изменений; один composition root
`ApiFoundationLayer`; тесты echo/mint/reject, identity, поля логов через
capture-logger, конверт; док — `docs/api/FOUNDATION.md`. Двухосевое
self-review (review-change, 2 субагента) — findings закрыты; реальный Sych
`deepseek_flash` / CI Sych: `NoBlockingFindingsInScope` / `CompleteForScope`,
findings/gaps none; `pnpm verify` зелёный, **356 тестов / 38 файлов**.

**T3.2 — done:** PR #27 (squash `ff15e51`, финальный head `678982d`, merge-гейт —
ветка включала main `69dbf5f`); Runs endpoints (create/get/list/cancel) с
типизированными 404/409/422, замороженные D5-422 / D2-200+409 семантики,
CAS-персистентность, application-layer; UNPROCESSABLE-ripple в web-mock
фикстурах закрыт (exhaustive `ERROR_BODY_BY_CODE`); тесты + док
`docs/api/RUNS.md`. Two-axis + 3 BE-advisors зафиксированы. CI на финальном head:
checks 1m21s, web-e2e 57s; Sych `deepseek_flash` — `NoBlockingFindingsInScope` /
`CompleteForScope` (2 advisory NIT: §4 cancel-row doc, finishedAt fallback
ordering — non-blocking). `pnpm verify` зелёный: **457 тестов / 51 файл**
(merged main).

**T3.3 — done:** `POST/GET-list/GET-id/DELETE /api/projects` через
application-layer (`apps/server/src/application/projects.ts`), domain policy
errors → 422 с точной reason, дубликат канонического `workspace_path` → 409
(T2.2 UNIQUE), get → 404, DELETE идемпотентен (204), каскад workflows через FK
`ON DELETE CASCADE`; repository подключён в `ServerLive` (PGlite в тестах,
Postgres в проде), T1.8-envelope + T3.1 request-id/логирование; тесты —
route-level in-process (каждый вид 400/404/409/422, порядок, delete, envelope,
request-id) + PGlite integration (UNIQUE-конфликт, каскад, порядок); док —
`docs/api/PROJECTS.md`. PR #34; `pnpm verify` зелёный (root suite + web);
реальный Sych `deepseek_flash`: NO_BLOCKING/COMPLETE; two-axis review + BE
advisors — Lead-run (session depth 0), findings закрыты до merge.
Merge `ad5b1c9`, финальный head `7333f6a`, merge-гейт — ветка включала main
`bfd33e5`. Перед merge Sych нашёл MEDIUM TEST-INTEGRITY (потерянный тест
shape-violating row для `findById`/`list`) — восстановлен в `7333f6a`
(`maps a shape-violating row to UnexpectedSqlError instead of a defect`); финальный
CI Sych — `NEEDS_EVIDENCE` / `PARTIAL` (gap только tool `MODEL_UNKNOWN`; 3 INFO
NIT: дублирующиеся repository-дубли, looser local envelope struct в одном тесте,
имя request-id теста шире его тела — follow-up polish, не блокируют). CI на
финальном head: checks 1m23s, web-e2e 51s. Тесты: **487 / 56** (root suite).

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T3.1 | API-фундамент: instance token/identity, request-id, логирование, envelope | T1.8 | M · **done (PR #21)** |
| T3.2 | Runs endpoints: create/get/list/cancel + 404/409 + тесты | T3.1, T2.1 | M · **done (PR #27)** |
| T3.3 | Projects endpoints + тесты; док — `docs/api/PROJECTS.md` | T3.2, T2.2 | M · **done (PR #34)** |
| T3.4 | Workflows endpoints (CRUD графа, validate 422) + тесты; `WorkflowId` в contracts, семантический `validateGraph`, CAS по `updated_at` | T3.2, T2.3 | M · **done (PR #37)** |
| T3.5 | WS live-events: контракт событий + replay-тесты | T3.2 | M |
| T3.6 | OpenAPI + Scalar docs, контрактные тесты (клиент не генерируем — см. OPENAPI.md) — done (PR #46) | T3.4 | S |
| T3.7 | HTTP parity replay: записанный корпус baseline → сравнение | T3.5 | L |
| T3.9 | События run: read-API `GET /api/runs/:id/events` (after/limit); словарь расширяется в T5.5a | T5.5a, T5.1b-1 | M · **done (PR #59)** |
| T3.10a | Run control: `pause`/`resume` endpoints + backend `pause`/`resume` signal + strict 409 (D-M2-4); domain `starting/working→paused`, `paused→waiting`; CLI `runs pause|resume`; web — T6.2c follow-up | T3.2, T5.1b-1 | M · **done (PR #53)** |
| T3.10b | Run control: `answer` endpoint + payload-сигнал (`needs-you → working`) — blocked on the ask/gate contract (T5.5d) | T5.5d | S |

**T3.6 — done (PR #46, squash `baff87e`):** `/openapi.json` (OpenAPI 3.1) + `/docs` (Scalar) контрактные
тесты: frozen operation inventory, уникальные `operationId`, served document
совпадает с `OpenApi.fromApi(Api)`, Scalar page; docs `docs/api/OPENAPI.md`
(источник истины, решение **не** генерировать клиент — web/CLI декодируют общие
Effect-Schema контракты, как добавлять маршруты, как потреблять извне). Ссылка из
FOUNDATION.

## Epic 4 — CLI

**T4.2 — done (PR #41, squash `e42b780`):** CLI commands on the frozen
`docs/product/cli-journey.md` contract: `runs list` (status/limit/JSON, empty-list lines),
`runs show` (human detail, 404→1), `runs cancel` (200/404/409, terminal never reported as
cancelled), `run` (mock create with `--prompt/--file`, bounded polling to terminal, done→0 /
failed|cancelled→1 / parked→3 per table, JSON final DTO, Ctrl-C cancel handshake incl. the
interrupt-during-POST line), `graph validate` (local V1–V31 with `--agents/--scripts`
`*.meta.json` sidecars, stdin `-`, V4 for unresolved keys; port-dependent rules run only with
sidecar metadata so the command matches the server's T3.4 validation surface). Shared
`printJson`/`firstLine`, typed `StaleWriteError`/`SettledOutcome`, frozen message strings,
docs `docs/cli/GETTING_STARTED.md`, fixtures; CLI tests 66/7 files (+26 before).
Merge-гейт: CI at `05a9336` green (checks/web-e2e/Sych findings none); at `a64810a` GitHub
Actions jobs could not start (account billing/spending limit) — merged under a documented Lead
exception with local `pnpm verify` green (root 571/70, CLI 66/7, web 134/16) and a CLI/test/docs-
only delta. Deferred (recorded): legacy `worca runs <id>` alias (AC-SHOW-5), `--project/--tag`
flags, SIGTERM pre-create cancel attempt, second Ctrl-C immediate 130, part of the request-body
test matrix. Re-run CI when billing is restored.

**T4.1 — done:** `apps/cli` (`@worca-next/cli`, bin `worca`) на `effect/cli` +
`@effect/platform-node`; `--version`/`version` (версия из `package.json`),
`--help`/`help` (generated), `health` (`GET /api/health`) и `identity`
(`GET /api/identity`) через маленький HTTP-модуль; `--json` — глобальный флаг,
один JSON-документ с DTO-ключами без обёрток; `--api-url` > `WORCA_API_URL` >
`http://127.0.0.1:4317`, невалидный URL — usage error ДО запроса, недоступный
сервер — exit 1 с actionable-строкой (D-CLI-2: без автостарта). Таблица exit
codes 0/1/2/3/130/143 зафиксирована и проверена; реализованы 0/1/2 и 143 (SIGTERM через собственный обработчик), 130 (SIGINT)
— runtime-сигнал, 3 (parked) объявлен для T4.3 и командами скелетона не
производится; `process.exit` в командах нет (код едет через
`Runtime.errorExitCode`). Тесты — реальное дерево команд через
`Command.runWith` с mocked `HttpClient` (без сети): версия/help, JSON-формы,
default/flag/env URL и precedence, unreachable/usage/non-2xx/contract, таблица
кодов. Док — `docs/cli/GETTING_STARTED.md`.
PR #28 (squash `df76c73`, финальный head `00f319d`; merge-гейт — ветка включала
main `97321b0`; конфликт скриптов `package.json` с T6.2 разрешён объединением).
CI на финальном head: checks 1m33s, web-e2e 1m2s; Sych `deepseek_flash` —
`NEEDS_EVIDENCE` / `PARTIAL` (gap только tool `MODEL_UNKNOWN`; 1 LOW IMPROVEMENT +
2 LOW NIT + 2 INFO NIT — кандидаты follow-up polish, не блокируют).

**T4.2 — done (PR #41, final head см. PR):** CLI-команды поверх HTTP API (без
сети в тестах): `runs`/`runs list` (full id, `--status` case-insensitive
клиентский фильтр, `--limit`, `--json` = `RunDto[]`), `runs show` (404 → exit 1),
`runs cancel` (200/404/409; терминальный run не выдаётся за cancelled),
`run` (`--prompt|--file`, `--mock`/`--engine mock`; create → печать полного id →
опрос 1 s с bounded wait; done→0, failed/cancelled→1, parked→3 (TTY→0);
`--json` — только финальный `RunDto`; Ctrl-C — cancel-handshake через
`Effect.onInterrupt` + teardown), `graph validate` (локальный V1–V31,
`--agents/--scripts` `*.meta.json`, stdin `-`, V4 для нерезолвнутых keyed-узлов;
0/1/2). T4.1-заглушки `run`/`runs` заменены реальными; остальные заглушки
называют тикет. Тесты: mocked `HttpClient` (list/show/cancel, create→poll→done
с проверкой последовательности запросов, JSON-only DTO, failed run 1+DTO, mock
422, usage 2 без запроса, parked 3/0, bounded timeout), фикстуры
`apps/cli/fixtures/graph/*` (valid/V5/V12/malformed), unit-тесты watch/cancel.
`pnpm verify` зелёный на review-fix head: **571 тест / 70 файлов** (+ CLI 65,
web 134). Реальный
Sych фиксировал MEDIUM (invalid id мог утечь дефектом) и LOW (harness читал
отсутствующие фикстуры как пустые) — исправлено: id на проводе opaque (без
decode), harness валит отсутствующий файл; финальный head подтверждается CI.
Deferred после review-fix раунда (зафиксировано, не реализовано): legacy-alias
`worca runs <id>` (`cli-journey.md` §1/§5.1) и флаги `--project`/`--tag`,
которые по §4.1 должны парситься и отклоняться с exit 2 и именем gap
(G-CLI-6/G-CLI-10) — сейчас это unknown flag (exit 2 без имени gap).

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T4.1 | CLI skeleton: `effect/cli`, version/help/health/identity, `--json`, коды выхода 0/1/2 (+143; 3 зарезервирован за T4.3); док — `docs/cli/GETTING_STARTED.md` | T1.8 | S · **done (PR #28)** |
| T4.2 | CLI-команды: `runs list/show/cancel`, `run` (mock, foreground), `graph validate` + `--json`; док — `docs/cli/GETTING_STARTED.md` | T4.1, T3.2, T3.4 | M · **done (PR #41)** |
| T4.3 | `worca run` (mock) + `--workflow/--engine/--guardrails` | T4.2 | M |
| T4.4 | `worca schedule` + `--at/--every/--after` | T4.3 | M |
| T4.5 | CLI golden-тесты: stdout JSON, exit codes, side effects | T4.4 | M |
| T4.6 | CLI parity-корпус baseline → сравнение | T4.5 | M |

## Epic 5 — Движки и guardrails

**T5.2b — done (PR #43, squash `de13ead`):** OMP wired into execution: selection `mock→mock`, else
`omp`; `engineRouterLive` dispatches per run from `runs.engine` (unknown/missing
pin = typed `EngineError`); `ExecutionLive` uses the router (mock + real OMP);
per-run `OmpConfig` from `WORCA_OMP_*` env with `<session-root>/<runId>` session
dirs; cached `ompDoctor` preflight on non-mock create with typed 422 +
actionable hint; web "Real engine (OMP)" now enabled (mock still default), CLI
`--engine omp`; old "real engines are not available until T5.2" copy removed from
server/docs/api/UI/CLI/mock dev server; tests use fake engines/doctor (no real `omp` in CI);
docs `docs/domain/omp-adapter.md#wiring-into-the-execution-path-t52b` + manual-run
recipe. Merge-гейт: CI jobs не стартуют (billing/spending limit); merged под
документированным Lead-исключением после локального `pnpm verify` (620 tests / 1
skipped) и `pnpm e2e:web` 29 passed (две устаревшие e2e-ожидания обновлены под
новую D5-семантику). Реальный `omp` вручную — за пользователем.

**T5.2 — done (PR #39, squash `a04fcb8`, final head `aa84140`):** OMP (oh-my-pi) engine adapter over
`omp --mode rpc`: argv-only spawn in the run cwd with per-run `--session-dir`, JSONL decode with
protocol-v1 pass-through + v2 `rpc_chunk` reassembly (1 MiB frame / 64 MiB reassembled caps), typed
`EngineError/protocol` on malformed frames (no throws, no defects), neutral event mapping
(status/progress/log/artifact, exactly one terminal `done`), session id/file artifacts +
`--resume`/`--restore`, model roles (`--model/--smol/--slow/--plan`), `--thinking`, `--max-time`,
`--max-cost` (exit 3 → typed cost-limit error), bounded abort (stdin → SIGTERM/SIGINT) with child
cleanup on stream failure/interrupt, stderr isolated, validated `OmpConfig` (maxCost/maxTime/tools
conflicts) with a T5.3 `extraArgs` seam, `ompDoctor` preflight. Auth stays OMP-native (child inherits
env; documented operator responsibility); real `omp` smoke is opt-in (`WORCA_OMP_SMOKE=1`) and was
not run — the user performs real runs. Two-axis review findings fixed in `aa84140` (typed decode,
single terminal event, `omp-config` tests, docs alignment).
Merge-гейт: CI at `6643865` green (checks/web-e2e/Sych findings none); at `aa84140` GitHub Actions
jobs could not start (account billing/spending limit) — merged under a documented Lead exception:
local `pnpm verify` green (570 passed / 1 skipped; CLI 26; web 134; lint/effect/single-source clean)
and the delta since the green CI was engines/docs/tests only. Re-run main CI when billing is restored.

**T5.1b-1 — done (PR #35, squash `a3905a6`, final head `b789644`):** execution seam: `ExecutionBackend` port
(`start`/`signal`/`cancel`, idempotent, backend-neutral), in-process backend that
claims `waiting→starting` through the single `RunStatusWriter` and folds the mock
engine stream into `run_events`; single-writer CAS + projection events
(`created/started/status/done`); migration `0006_execution_seam` adds
`runs.engine` (pinned, DB-internal), `runs.graph_snapshot_hash` (DB-internal),
`runs.heartbeat_at` + `run_events` (unique `run_id,sequence`, FK cascade); API
create accepts `mock:true` and executes it, non-mock creates were refused pending T5.2 (the refusal was lifted in T5.2b);
cancel goes through
writer+`backend.cancel`; docs `docs/domain/execution-seam.md` + ADR 0002
Enforcement; outbox/dispatcher/recovery stay T5.1b-2 (documented non-durable
window).
Merge-гейт — ветка включала main `da0911c`; CI на финальном head: checks 1m49s,
web-e2e 55s; Sych `deepseek_flash` — `NEEDS_EVIDENCE` / `PARTIAL` /
`LIMIT_REACHED`, **Findings: 1 LOW NIT** (`workflowsMemoryRuntime` дважды в
`TestLayer` pipe — follow-up polish; MEDIUM/RULE_VIOLATION/DEFECT нет). MEDIUM
TEST-INTEGRITY на предыдущем head закрыт видимыми CAS/error-mapping assertions
(`api.test.ts` 14, `runs.test.ts` 9, `runs-service.test.ts` 5; moved-suite run
42 tests) + before/after таблица в PR body; lockfile hunk reverted; doc comment
fixed; idempotency asserts exactly one `started` event + gap-free sequences.
Тесты: root **517 / 62** (+26 CLI, +73 web). Deferred → T5.1b-2: 2 LOW test/doc
NITs + `listStaleActive` ANY(array) candidate; migration-map-order candidate —
informational (migrator sorts by id).

**T5.1 — done:** PR #31; `EngineAdapter`-порт, детерминированный `MockEngineLive`
(Clock-driven, без spawn/сети) и маппер `EngineEvent → Run` через
`transitionRun` (+ failure-маппинг и идемпотентность для уже осевшего run);
общий contract-suite для любого адаптера; D5-правило выбора (`engineSelectionFor`);
порт/события/маппинг/матрица/capability/D5: [engine-adapter.md](../domain/engine-adapter.md).
Реальные адаптеры — T5.2/T5.4; проводка исполнителя (чтение `CreateRunInput.mock`
и fold стрима) — T3.2/T4.3.
PR #31 (squash `35c4a7f`, финальный head `dbe2b8b`; merge-гейт — ветка включала
main `3add396`). CI на финальном head: checks 1m35s, web-e2e 1m6s; Sych
`deepseek_flash` — `NEEDS_EVIDENCE` / `PARTIAL` (gap только tool
`INVALID_REFERENCE`; 1 LOW IMPROVEMENT: contract-suite проверяет capabilities
только по типу, не по declared values — follow-up polish, не блокирует; INFO nit
про duplicated settle loop оставлен осознанно). Тесты: root **424**, CLI **26**,
web **32**.

**T5.3 — done (PR #50):** contract `GuardrailsMode` (`permissive|normal|strict`,
default `normal`), `CreateRunInput.guardrails?` (API 400 on unknown) и
`RunDto.guardrails` (эффективный режим наблюдаем через публичный API); чистый
компилятор в `packages/engines/src/guardrails.ts` — исчерпывающая таблица
mode→OMP policy: `permissive` = все builtin tools + `--auto-approve` (без
`--tools`), `normal` (default) = `read,glob,grep,find,edit,write,bash,task,todo,ask,web_search`
+ `--approval-mode write`, `strict` = `read,glob,grep,find` + `always-ask`; всем
наборам добавляются `--no-extensions --no-skills`, чужие `extraArgs` сохраняются.
Allowlist сверен с реальным каталогом OMP (`web_fetch` убран — OMP отвергает
неизвестные `--tools`); `OmpConfig.autoApprove` → `--auto-approve`. Wiring:
env default `WORCA_OMP_GUARDRAILS` (опечатка → один warning на старте + `normal`),
per-run override побеждает; режим живёт в `GuardrailModes` Context service
(in-memory M1, задокументировано: non-durable runs, после рестарта DTO-поле
отсутствует) и доезжает до OMP через `ompConfig` seam (`engine-router-live.ts`).
CLI `--guardrails` (invalid → exit 2 до запроса); web-форма — minimal honest
selector с «Server default» (поле не отправляется, env-default работает); дока —
`docs/domain/guardrails.md` (точный mapping, precedence, durability и
**not-a-sandbox** предупреждение). Тесты без реального `omp`: matrix/argv/
precedence/allowlist-guard, server DTO+400, marker OMP adapter видит
скомпилированный strict-конфиг через реальный `EngineRouter`, CLI body capture,
web submit (включая clear-to-default). Гейт `pnpm ci:local` (verify + e2e +
real Sych) зелёный; Sych `deepseek_flash`: `NoBlockingFindingsInScope` /
`Partial` (partial — только read-only tool cache), LOW/INFO исправлены. Review:
Standards+Spec и 3 BE advisor находки закрыты (см. PR).

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T5.1 | Интерфейс engine adapter + mock (детерминированный) | T1.9 | M · **done (PR #31)** |
| T5.1b-1 | ExecutionBackend порт + in-process backend + single status writer + run_events envelope/store + engine/graph/hash columns | T3.2, T5.1 | M · **done (PR #35)** |
| T5.1b-2 | Transactional outbox: run_commands atomicity + dispatcher (claim/retry/fail) + recovery scan — **in review (PR #47)** | T5.1b-1 | S |
| T5.2 | OMP adapter (oh-my-pi): spawn, JSONL/RPC stream, resume/restore, model roles — done (PR #39) | T5.1 | L |
| T5.2b | Wire OMP into the execution path: selection, engine router, per-run config, doctor | T5.2 | M · **done (PR #43)** |
| T5.3 | Guardrails compiler: Permissive/Normal/Strict → OMP tools/approval/config — done (PR #50) | T5.2 | M |
| T5.4 | Доп. адаптеры (Codex/Copilot/Cursor) — deferred, только если понадобятся | T5.2 | L |
| T5.5a | Workflow-run activation: контракты (вкл. события `step/artifact/approval/loop/warning`) + миграция **0009** (`workflow/project/snapshot/workdir`, `steps.cycle/cancelled`, `artifacts.attempt` — D-M2-6; `project_id/workflow_id` без FK — D-M2-7) + snapshot/preflight + `GET /api/runs/:id/steps` | T3.2, T3.4, T2.4, T5.5b | M · **review (PR #52)** |
| T5.5b | Agent registry v0 + flow ports + registry `portsFn` для `validateGraph` — done (PR #48) | T1.5, T1.6a, T1.7 | S |
| T5.5c | Executor v1: acyclic scheduler, OMP-сессия на узел, промпт-конструктор, step/status события, fail/cancel/quiescence — done (PR #54) | T5.5a, T5.5b, T5.2b, T5.1b-1 | M |
| T5.5d | Циклы (default `clean` — D-M2-2) + human gates + pause/resume/answer wiring (строгий 409 — D-M2-4) + resume из шагов (OMP --restore) | T5.5c, T3.10a, T5.1b-2 | M |
| T5.5e | Артефакты + storage v0 (local FS) + `GET /api/runs/:id/artifacts[/:id/content]` | T5.5a, T5.5c (+T5.6 только для `diff.patch`) | S · **review (PR #57)** |
| T5.6 | Worktree-per-run изоляция (git worktree / copy fallback, resume, cleanup D-M2-3 + non-durable window) | T5.5a, T2.2/T3.3 | S–M · **done (PR #55)** |
| T5.6a | Harden worktree tests against mutating the enclosing repo (TMPDIR outside checkout, fixtures outside, repo-state guard) | T5.6 | XS · **in review** |

## Epic 6 — UI

**T6.2a — done (PR #33, squash `b95f5b9`, final head `f3e536a`):** реальный `/runs` по `docs/design/runs-ui.md` +
`docs/product/runs-experience.md` §S1: 4 urgency-секции (`Needs you`/`Running`/
`Waiting`/`Recent`) с фиксированным порядком и сортировкой, 5 колонок
(Status/Run/Started/Duration/Updated), все 9 статусов через единый status-map
(`interrupted` → `Stopped`), client-side фильтр/поиск (150 ms debounce)/сортировка
и cap 25 строк на секцию, состояния loading/empty/filtered-empty/error/partial
(poll error banner), freshness «Updated N ago», polling списка 5 s (per
`flows.md`), пауза на скрытой вкладке, backoff 3→6→12→30 s, `aria-busy`,
`aria-live` анонсы переходов, нативный табличный tab-order. Токены из
`docs/design/tokens.json` (light/dark, status-* tones, типографика) в
`app/styles/main.css`; `common/ui`: Badge/StatusDot/Table/Button/Spinner/
EmptyState/ErrorState/Card по `components.md`; данные только через
`modules/runs` + `modules/http` (HttpError теперь несёт конверт `code`/`message`).
Тесты: **73 unit/component (10 файлов)** + **19 Playwright** против mock API
(секции, filter/search/sort, cap, create→working→done, error+keyboard retry).
Явные пробелы (design G1–G7, без dead UI): server-side list query, PR-derived
слова, failure reason, cancel/pause/resume, events/diff, push-канал, mock-выбор;
run detail — отдельная T6.2b; `New run` ведёт на `/runs/new` (форма — T6.3a).
Theme-generator — follow-up. FE-advisor pass 3/3 (7 notes: all fixed —
waiting sort, error copy/cause, generic table label hook, disabled Button,
refresh placement, poll interval injection/env).
CI на финальном head: checks 1m40s, web-e2e 57s, MERGEABLE; two-axis review +
FE-advisors 3/3 (7 notes fixed). CI Sych = **`ATTENTION_REQUIRED` / `PARTIAL` /
`LIMIT_REACHED`** с одним **HIGH EFFECT-01** finding на
`apps/web/src/modules/runs/{status.ts,use-runs-url-state.ts,use-runs.ts}`.
EFFECT-01 — это Effect-TS registered-effects ledger rule; у фронтенда нет
Effect effect registry/Layer graph, поэтому правило неприменимо — реальные
эффекты хуков (polling timers, visibility pause/resume, cleanup) покрыты
fake-timer тестами `use-runs.test.tsx` и 19 Playwright-флоу. Код-дефекта нет;
implementer задокументировал это в PR body. **Lead-approved exception**: этот
артефакт не блокирует UI-milestone; записан здесь дословно. В том же артефакте —
MEDIUM TEST-INTEGRITY item (перемещённый/удалённый test-файл,
`LIMIT_REACHED`-ограничения видимости) — также артефакт ревью-бюджета, не
код-дефект. Run detail — отдельная T6.2b (deferred).

**T6.2b — done (PR #36, squash `7f13b52`, final head `3e23b48`):** `/runs/:id` по `docs/design/runs-ui.md` (Run detail) +
`docs/product/runs-experience.md` §S2: breadcrumb `Runs / <id8>`, один `h1`
(первая строка prompt, ≤120 code points), status line (mark + слово; `interrupted`
→ `Stopped`) с `Updated N ago`, facts `<dl>` (Status/Created/Started/Finished/
Duration/Run ID с Copy), полный prompt (`white-space: pre-wrap`), state notes
(`Waiting to start.`/`This run is waiting for an answer.`/`Stopped before
finishing.`/`This run failed.`), loading (тихая строка после 300 ms, `aria-busy`),
404 (`Run not found.` + Back to runs), load error (`Could not load this run.` +
reason + `Nothing changed.` + Try again + Details), partial (poll error →
`Updates paused — retrying…`, данные остаются), 3 s polling с паузой на скрытой
вкладке и backoff 3→6→12→30 s, переход в terminal останавливает таймер и
анонсируется `aria-live`. Действия только из frozen matrix: **Cancel** для
`waiting|starting|working|needs-you|paused|interrupted` (confirm-диалог, Esc,
initial focus на безопасном выборе; `200` рендерит authoritative DTO; `409` →
nota «This run already finished.» + refetch; `404` → not-found; network → inline
error с retry), **Retry** только для `failed` (создаёт НОВЫЙ run через
`POST /api/runs {prompt}`, навигация на новый id + `New run started.`; старый
не мутируется), **Copy run ID**, **Refresh**, `New run` (форма — T6.3a).
Расхождения design↔product AC, где выбраны AC: отсутствующие bookends
**опускаются** (S2-1), Duration считается по S2-2 (finished−started / now−started
живого / now−created у waiting; у cancelled-from-waiting отсутствует); дизайн
рисовал `—`/`—` — в TICKETS фиксируем, что AC — источник истины. Cancel
рендерится, хотя design G4 писал «no endpoint»: T3.2 добавил
`POST /api/runs/:id/cancel`, matrix разрешает — dead-button запрещён, поэтому
действие живое. Mock: `POST /api/__mock/runs` теперь возвращает созданные DTO
(id для e2e), добавлен `POST /api/runs/:id/cancel` (200 RunDto / 404 / 409) и
тесты store-переходов. Тесты: **121 unit/component (14 файлов)** + **23
Playwright** (list→detail, direct 404, cancel+Esc, retry→new run). Deferred:
events/logs/diff (G7/G8), answer-affordance для `needs-you` (нет ask-контракта),
`/runs/new` (T6.3a), toast вместо inline `New run started.` (T6.3), server-side
detail err-details вне envelope. Решённые расхождения/дрейф, зафиксированные
явно: (a) `document.title` — design говорит `<run title> · Runs · Worca`,
product S2-4 — `Run <id8> · Worca`; выбран literal AC `Run <id8> · Worca`
(AC — источник приёмки), design-вариант записан здесь; (b) `/runs/new` —
статический route-заглушка с generic `Page not found` (раньше dynamic
`/runs/:id` ловил `new` и делал fetch + «Run not found»); форма — T6.3a;
(c) design `runs-ui.md` §Actions и G4 + `flows.md` до сих пор пишут «Cancel …
not rendered — no endpoint», хотя T3.2 endpoint есть и кнопка теперь живая:
design-doc должен обновить владелец дизайна (не входит в scope T6.2b);
(d) shared polling primitives (`polling.ts`: retry ladder, visibility rule,
timer cleanup) вынесены, но два orchestration-хука (list/detail) остаются —
полная унификация контроллера записана follow-up риском.
CI на финальном head: checks 1m26s, web-e2e 1m5s; Sych `deepseek_flash` —
`NEEDS_EVIDENCE` / `PARTIAL` / `LIMIT_REACHED`, **findings empty** (no
MEDIUM/LOW/DEFECT; gaps tool-only EFFECT-01/02 `MODEL_UNKNOWN` + budget), so
merge-гейт чистый; merge-гейт — ветка включала main `718e76a`. Teardown-LOW
(abort + clear controller refs) и isRefreshing-id-change LOW исправлены и
покрыты тестами (web **121/14**). Deferred: events/logs/diff (G7/G8),
needs-you answer affordance (нет ask-контракта), `/runs/new` (T6.3a), toast
вместо inline (T6.3), design-doc drift (G4 cancel line, document-title variant).

**T7.0 — done (PR #44, squash `00e8d3b`):** GitHub Actions для приватного репо метерится; при
исчерпании минут/spending limit job'ы падают за секунды. `pnpm ci:local`
(`scripts/ci-local.sh`) прогоняет `pnpm verify` + `pnpm e2e:web` +
`scripts/review-sych.sh` (реальный `deepseek_flash`) локально; Sych DB/artifacts
живут в `.tools/`, caller-provided `SYCH_DATABASE_URL`/`SYCH_CONFIG` важнее
`~/.config/sych/env` (read-only HOME не ломает запуск); `PLAYWRIGHT_BROWSERS_PATH`
по умолчанию `.tools/ms-playwright`. Мержи при недоступном CI — только
документированным Lead-исключением с локальным evidence.

**T6.8 — done (PR #42, squash `b93ce38`, final head `fef4061`):** было — плоские
`modules/runs/*.tsx|ts` (40 файлов в корне) и `modules/http/client.ts`; стало —
обязательная раскладка (naming по user-фидбеку: `containers/` = «умные»,
`presentational/` = «глупые»):

```
modules/runs/                       modules/http/
  index.ts        (public API)         index.ts      (public API)
  model/          (8 use-* hooks)      lib/client.ts (fetch+decode, infra exception:
  containers/     (10 smart)                         no model/containers/, documented)
  presentational/ (13 dumb)            __tests__/client.test.ts
  lib/            (7 pure helpers/ACL)
  __tests__/      (13 test files)
```

- Classification: `RunRow/RunStatusMark/RunStatusLine/RunsSection/RunsHeader/
  RunsToolbar/NewRunHeader/NewRunLink/EngineSelector/DiscardPromptConfirm/
  RunDetailHeadActions` → `presentational/` (props/slots, no hooks); `RunsView/
  RunDetailView/NewRunView/RunsListState/RunDetailContent/RunDetailLoaded/
  RunDetailStates/RunFacts/RunDetailHeader/CopyRunId/RunCancelDialog` →
  `containers/` (domain props, hooks/composition); 8 hooks → `model/`; pure
  ACL/helpers → `lib/`. Behaviour unchanged.
- Enforcement: `check-module-layout.mjs` теперь дополнительно запрещает
  relative-import, выходящий за границу модуля; `check-architecture.mjs`
  фикстуры обновлены на `containers/presentational` + escape-case. Т.к. мандатная
  раскладка требует intra-module `../`, в `.oxlintrc.json` добавлен узкий
  override `import/no-relative-parent-imports: off` **только** для
  `apps/web/src/modules/**` — границу компенсирует layout-checker (scope
  exception, отмечен в PR). Тексты правила (AGENTS root + apps/web,
  FRONTEND_STANDARD §2.1, feod.profile.md) приведены к фактическим именам.
- Тесты: **134 unit/component (16 файлов)** + **29 Playwright** зелёные,
  `pnpm verify`/`e2e` — см. PR.
- Merge-гейт: CI jobs не стартуют (billing/spending limit) — merged под
  документированным Lead-исключением после локального `pnpm verify` (root 610/74,
  web 134/16) и `pnpm e2e:web` 29 passed; Sych финальный
  `NO_BLOCKING_FINDINGS_IN_SCOPE` / `COMPLETE_FOR_SCOPE`; two-axis + FE advisors 3/3
  закрыты.

**T6.3a — done (PR #40, squash `6b2743c`, final head `500f669`):** `/runs/new` по `docs/product/runs-experience.md` §S3 +
`docs/design/flows.md` Flow A: страница с breadcrumb, `h1` `New run`, одним
обязательным полем `What should the run do?` (`Textarea`, visible label,
`(required)`, `spellCheck=false`, счётчик символов — лимит не выдуман, контракт
его не задаёт), селектором движка (Mock engine выбран по умолчанию; Real engine
disabled с объяснением «Real engines arrive with T5.2») и одной primary
`Start run`; `Cancel` возвращает на `/runs`, а при непустом prompt сначала
показывает inline-подтверждение `Discard this prompt?` (Keep editing/Discard).
Submit: `POST /api/runs { prompt, mock: true }` через `modules/http.createRun`
(ACL → client `Run`), disabled/`aria-busy` во время запроса, double-submit
заблокирован, Cancel работает и во время запроса (поздний успех не уводит со
страницы); успех → `navigate(replace)` на `/runs/:id`, detail-поллинг показывает
прогресс. Ошибки остаются в форме, prompt сохраняется: `400` → inline field
error (envelope `message`) + фокус на поле; `422` → actionable engine-ошибка;
`500`/network → `ErrorState` `Could not start the run.` + `Nothing changed.` +
`Try again` (повторный submit) + Details. A11y: `Field` wires `htmlFor`/
`aria-describedby`/`aria-invalid`, один `h1`, фокус на поле, документ-title
`New run · Runs · Worca`; `New run` CTA списка/пустого состояния/detail теперь
ведут на реальную форму (404-заглушка удалена). Mock: `POST /api/runs`
поддерживает `mock: true` (создаёт waiting), `mock: false` → `422
UNPROCESSABLE` (как реальный сервер после T5.1b-1), новый mock-контрол
`createErrorCode` для e2e-ошибки. Тесты: 134 unit/component (16 файлов) +
**29 Playwright** (list→new→create(mock)→detail Working→Done, пустой submit,
API error + retry). Расхождения/дрейф: design/flow A рисует форму как dialog, а
маршрут T6.3a — страница `/runs/new` (выбран page, как в задаче и product S3);
product S3-5 разрешает mock-селектор только при end-to-end поддержке — после
T5.1b-1 она есть, поэтому селектор показан; components.md советует
`spellcheck=true` для prompt, product S3-7 требует off — выбран S3-7 (safety).
Deferred: real-engine selection (T5.2), workflow/engine/guardrails controls
(T3.4/T5.3), attachments/advanced options, toast (T6.3).
Merge-гейт — ветка включала main `3a53db3`; CI на финальном head: checks 2m9s, web-e2e 58s;
Sych `deepseek_flash` — `NoBlockingFindingsInScope` / `CompleteForScope` (Findings: 1 LOW NIT:
omitted-flag 422 case asserts only status, not error code — follow-up polish; gaps none).
Тесты: web **134 / 16**, **29 Playwright**.

**T6.2c-2 — in review (Timeline + Artifacts + Changes):** `/runs/:id` получил
секции ниже Activity: **Timeline** (`GET /events` cursor append `after`,
limit 200, typed payload summaries, `role="log"`/polite append-анонс, load/error/retry,
cap note), **Artifacts** (`GET /artifacts` grouped by nodeExecutionId; content
`GET /artifacts/:id/content` — text/json/diff в `<pre>`, JSON pretty, diff
line-prefix tones, no `dangerouslySetInnerHTML`; >2 MiB/binary → download;
per-artifact 404/500 + retry), **Changes** только при наличии `diff`-артефакта
(без dead tab). Prompt-only runs скрывают Timeline/Artifacts/Changes.
Instance: `model/use-run-events.ts`, `use-run-artifacts.ts`,
`use-artifact-content.ts`, `containers/TimelineSection.tsx`,
`RunEvidenceSections.tsx`, `WorkflowDetailSections.tsx`, `presentational/EventRow`,
`ArtifactContentPanel`, `DiffPre`, `lib/run-event|artifact|artifact-content`.
Mock: workflow seed events (created/started/step + cursor-appended warning через
окно), artifacts (output/verdict/log/diff/session/binary) + raw content route;
contract guard декодирует events/artifacts. Design `runs-ui.md` + TESTING.md
обновлены. Contract gap: approval answer endpoint отсутствует — approval events
показываются, ответ остаётся follow-up. Тесты: web **163 unit/19 файлов**,
e2e **35** (timeline/artifacts/diff + prompt-only hide) — gates см. PR.

**T6.2c-1 — in review (Activity steps + Pause/Resume):** `/runs/:id` получил
Activity-секцию ниже Overview/actions: `GET /api/runs/:id/steps` через
`modules/http.fetchRunSteps` (`StepDto[]` декодируется контрактной схемой,
ACL `lib/to-step.ts`), упорядоченный `<ol aria-label="Run steps">`:
state mark+word по всем 6 состояниям шага, `nodeId`/`nodeExecutionId`, `Attempt`,
`Cycle` при >1, `Created`/`Updated` relative + `title` absolute, duration для
терминальных шагов; empty-state `No steps — this run has no workflow.` для
prompt-only; loading/load-error/retry/poll-pause, poll 3 s на интервале детали с
паузой скрытой вкладки, polite-анонс изменений шагов раз на poll. Instance:
`model/use-run-steps.ts`, `containers/ActivitySection.tsx`,
`presentational/StepRow.tsx`/`StepStateMark.tsx`, `lib/step.ts`/`to-step.ts`.
Pause/Resume: `POST /runs/:id/pause|resume` через `modules/http`; кнопки только
для `starting|working|needs-you`/`paused` (dead controls отсутствуют), pending/loading,
authoritative DTO → `applyRun`; `409` → neutral «This run already changed —
refreshed.» + refetch, `404` → not-found; ошибки в едином action-error канале.
Mock: `GET /runs/:id/steps` (seeded 3-node workflow run прогрессирует по окну),
`POST pause/resume` с 409 на нелегальный переход + `controlErrorCode` toggle;
contract guard декодирует steps. Contract gap (не выдумывали): `StepDto` не
содержит step `startedAt/finishedAt`, поэтому duration = created → последний
переход и только для терминальных состояний; event timeline/artifacts остаются
T6.2c-2. Design `runs-ui.md` обновлён (§Activity, actions matrix, G4/G5).
Тесты: **153 unit/component (17 файлов)** + **33 Playwright** (workflow steps
progress/pause/resume, prompt-only + workflow-waiting empty, 409 notice,
mock illegal-transition 409 API) — gates см. PR.
Fallback: `StepDto` не содержит `workflowId`; клиентский `Run` теперь несёт
optional `workflowId` (ACL), чтобы отличать «нет workflow» от «workflow ещё не
started»; docs/standards/TESTING.md (toggle list/cancel-pause-resume wording)
остаётся follow-up — вне write-scope тикета.

**T6.2-mock — done:** PR #29 (squash `d709331`, final head `41e1e2d`, merge-гейт
main `17c8494`); `mock-config-server` 4.0.3 (devDependency
`apps/web`) + `apps/web/mock-server.config.ts` с контрактными маршрутами
`GET /api/health`, `GET /api/identity`, `GET /api/runs`, `GET /api/runs/:id`,
`POST /api/runs`: stateful create→list, 3-секундное polling-окно
(`waiting → working → done`), delay/error-code toggles и явные `400/404/409/500` с
`ApiErrorEnvelope`. Contract guard: builder'ы типизированы `@worca-next/contracts`,
`apps/web/mock/__tests__/mock-contract.test.ts` декодирует каждый payload.
Playwright поднимает Vite + mock API (`webServer` массив), e2e ходит через
`VITE_API_BASE_URL` (mock-код не в бандле, lint-запрет + arch-фикстура),
**14 smoke-сценариев** включают list states и create→in-progress→done (list-poll
завершает started-run); `E2E_TARGET=real` переключает на реальный backend без
правок селекторов (полная real-приёмка — после T3.2/T5). Unit: **32
тестов/6 файлов** (включая store state machine). Политика и switch-over —
`docs/standards/TESTING.md`. Two-axis review (2 оси) + FE-advisor pass (3/3, 9
notes: все исправлены). CI на финальном head: checks 1m20s, web-e2e 54s,
Sych `deepseek_flash` = `NoBlockingFindingsInScope` / `CompleteForScope` (3
advisory LOW/INFO polish — кандидаты follow-up; unverified-кандидат про
`E2E_TARGET=real` state isolation — non-blocking). Явные пробелы:
cancel/events/paging (нет контракта — нет UI). Остаток T6.2 (run page/overview/diff) —
отдельная работа.

**T6.1 — done:** PR #26 (squash `f443cf2`, final head `93a4045`); FEOD-профиль `apps/web/feod.profile.md` (слои
`global → common → modules → pages → app`, alias `@/`, public API модулей,
`common/{ui,config,libs}` — user-mandated override FEOD); React 19 + Vite 8 +
TS 7 + Tailwind 4 + shadcn-примитивы; маршруты `/runs` (loading/empty/error/
data) и 404; единственный `modules/http` с Effect-Schema-декодированием
`@worca-next/contracts` и anti-corruption `RunDto → Run`; стандарт
`docs/standards/FRONTEND_STANDARD.md` (arrow-only компоненты, hooks, state/ACL,
токены, a11y, тесты); enforcement в `.oxlintrc.json` (react/jsx-a11y + FEOD
`no-restricted-imports`, `import/no-relative-parent-imports`, запрет `fetch` вне
`modules/http`) с fixture-доказательством `test:architecture`; root-скрипты
`dev:web/build:web/typecheck:web/test:web/e2e:web`, CI-шаги; **17
unit/component-тестов (4 файла) + 5 Playwright smoke, CI-джоба `web-e2e`** (44s
на финальном head). Two-axis review + FE-advisor pass (3/3, 8 notes: 4 fixed,
4 follow-ups); CI Sych `deepseek_flash`: `NoBlockingFindingsInScope` (coverage
PARTIAL — tool `REQUIRED_OVER_BUDGET`, только LOW/INFO polish); merge-гейт —
ветка включала main `635eeb0`; main CI зелёный. Follow-up:
`@o-feod/oxlint-structure-plugin`, type-aware rules, `@worca-next/contracts/types`,
6 advisory LOW/INFO из финального Sych-ревью.

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T6.1 | React/Vite shell, роутинг, дизайн-токены, shadcn | T3.6 | M · **done (PR #26)** |
| T6.2 | Runs list + run page (overview/diff) | T6.1, T3.2 | M · **mock API + list + run detail done (PR #29/#33/#36); diff/events/logs — deferred (G7/G8)** |
| T6.2c | Run detail: Activity (шаги+события), Changes (diff), Artifacts, Approval banner + Pause/Resume | T3.9, T5.5e, T6.2 (+T3.10a/T3.10b) | M · **T6.2c-1 done; T6.2c-2 (timeline/artifacts/diff) in review; approval answer follow-up** |
| T6.3 | New run form (workflow, engine, guardrails) | T6.2, T3.4 | M · **T6.3a done (PR #40); rest deferred (engine T5.2, guardrails T5.3, editor T6.4)** |
| T6.4 | Workflow editor (canvas, library) | T6.3 | L |
| T6.5 | Chat (home, run cards, commands) | T6.2 | L |
| T6.6 | Settings: guardrails/models/MCP | T6.1 | M |
| T6.7 | Playwright visual parity по маршрутам | T6.2–T6.6 | L |
| T6.8 | Frontend module layout: папки model/containers/presentational/lib, dumb-vs-smart, enforcement + docs | T6.1 | M · **done (PR #42)** |

**Дизайн-референс Runs UI (task-49, обязателен для T6.1–T6.3):**
[`docs/design/runs-ui.md`](../design/runs-ui.md) — IA списка и страницы прогона, 9 статусов,
состояния, a11y; [`docs/design/tokens.json`](../design/tokens.json) +
[`tokens.md`](../design/tokens.md) — токены (Tailwind v4 + shadcn, light/dark, WCAG AA);
[`flows.md`](../design/flows.md) — три сценария (первый прогон, идёт, упал+retry);
[`components.md`](../design/components.md) — контракты `common/ui`. Доки не изобретают API:
пробелы помечены (list-пагинация, retry/cancel, причина падения, push).

**Продукт-референс M1 (product spec, обязателен для T6.2–T6.5, T4.x, T3.2):**
[`docs/product/runs-experience.md`](../product/runs-experience.md) — Runs-опыт M1
(экраны, состояния, AC-RUN); [`docs/product/cli-journey.md`](../product/cli-journey.md) —
CLI-джорнеи `worca run/runs/graph validate` (exit-коды, `--json`);
[`docs/product/priorities.md`](../product/priorities.md) — приоритеты Epic 3–6 и
7 предложенных M1-тикетов; [`docs/product/definition-of-done.md`](../product/definition-of-done.md) —
DoD продуктовых тикетов. M1-решения заморожены, пробелы помечены владельцами.

**Продукт-референс M2 (executor; обязателен для T5.5a–e, T5.6, T3.9, T3.10, T6.2c):**
[`docs/product/executor-contract.md`](../product/executor-contract.md) — что значит
«запустить workflow» (snapshot → планировщик → OMP-сессия на узел → артефакты/события →
inspect), контракты данных/API M2, циклы и human gates, resume после рестарта, worktree
изоляция, разбивка на атомарные тикеты и таблица обязательности для M2.0/M2.1.
**Решения Lead по §17 (D-M2-1…7) зафиксированы** (quiescence=failed; `onExhausted`
default clean; worktree cleanup keep-on-failed; строгий 409 для pause/resume/answer;
prompt всегда с original request; миграционные колонки; `project_id/workflow_id` без FK —
known gap). M2.0 acceptance checklist — Приложение A спеки.

## Epic 7 — Cutover

| ID | Тикет | Deps | Size |
|---|---|---|---|
| T7.0 | Local CI gate (`pnpm ci:local`: verify + e2e + Sych) for GitHub Actions outages | — | S · **done (PR #44)** |
| T7.1 | Shadow-режим и feature flags | T3.7, T4.6 | M |
| T7.2 | Docker/релиз 2.0, миграция документации | T7.1 | M |
| T7.3 | Финальный VERIFICATION + sign-off | T6.7, T7.2 | M |

## Порядок исполнения

`T1.1 → T1.2 → T1.3 → T1.4` (домен графа, паритет),
параллельно `T2.1 → T2.2 → T2.3`, затем `T3.2`, `T4.1 → T4.2`, `T5.1`.
UI стартует после стабильного API (`T3.6`).

M2.0 (workflow executor, happy path): `T5.5b → T5.5a → (T5.6 ‖ T5.5c) → T5.5e →
T3.9 → T6.2c` (Activity/Changes/Artifacts). M2.1 — `T5.5d + T3.10` поверх recovery из
`T5.1b-2`, затем approval/pause-часть T6.2c. Детали и acceptance criteria —
`docs/product/executor-contract.md` §16.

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
