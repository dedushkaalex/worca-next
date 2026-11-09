# Контракт исполнителя workflow (M2)

Статус: **черновик продуктовой спецификации** (Lead, 2026-11-09). Определяет, что
значит «запустить workflow» в M2, какие контракты данных/API для этого нужны и из
каких атомарных тикетов состоит работа. Реализации пока нет: tickets — предложение.

Текущее состояние (main `126587a`): Run исполняется как **одна OMP prompt-сессия**
(`ExecutionBackend` → `EngineAdapter` → `omp --mode rpc`); графы workflow живут в
БД/API (`workflows`, `GraphTemplate`, V1–V31), но **никогда не исполняются**.
`pipeline_steps`/`artifacts`/`run_events` уже существуют (T2.4, T5.1b-1), но никем
не заполняются исполнителем. Тикета на graph/pipeline executor нет.

В работе (не дублировать, интегрироваться): **T5.3 guardrails compiler** и
**T5.1b-2 transactional outbox + recovery** (см. §13).

## 1. Термины

| термин | значение |
|---|---|
| **Workflow** | project-scoped документ `{id, projectId, name, graph}`; граф v2 (`GraphTemplate`: nodes/wires/sessions) |
| **Run** | один запуск: `runs` row + lifecycle (9 статусов) |
| **Граф-снимок (snapshot)** | канонический `GraphTemplate`, замороженный в момент create; исполняется ровно он, даже если workflow отредактировали |
| **Узел (node)** | элемент графа: kind ∈ `task / agent / script / end / and / or / combine`, `id`, `key` (agent/script), `config` |
| **Шаг (step / node execution)** | одна серия попыток исполнения узла в одном визите; строка `pipeline_steps`; `node_execution_id` |
| **Визит / цикл (cycle)** | номер исполнения узла в цикле, 0-based; `node_execution_id = '<nodeId>@<cycle>'` |
| **Попытка (attempt)** | номер попытки в рамках шага (retry/resume), 0-based; увеличивается на том же шаге |
| **Волна (pass)** | один проход планировщика по `launchOrder`; узлы, готовые в волне, запускаются в её слотах |
| **Вход/выход (порт)** | типизированный `md / json / void / any`; выход с `when` (`always / blocking / clean`) и/или `loop` |
| **Событие (run event)** | immutable запись `run_events` (timeline для UI/CLI) |
| **Артефакт** | файл, произведённый run/узлом; в `artifacts` — только метаданные, байты за `storage_ref` |

## 2. Что значит «запустить workflow» (M2)

Один run исполняет замороженный граф до терминального статуса:

1. **Create.** `POST /api/runs` c `workflowId` (опционально `projectId` для
   prompt-only) → preflight → snapshot → `runs` row (`waiting`) → `ExecutionBackend.start`.
2. **Activation.** Исполнитель читает snapshot, резолвит порты всех узлов
   (agent registry + flow ports), проверяет поддерживаемость фич M2, материализует
   `pipeline_steps` всех узлов (`pending`, cycle 0) и переводит run `starting → working`.
3. **Task.** Узел `task` срабатывает один раз: артефакт `task.md` = `runs.prompt`.
4. **Планирование.** Волны по `launchOrder`: узел готов, когда решены все его входы
   (см. §6). Готовые keyed-узлы (agent) запускаются параллельно в пределах лимита,
   flow-узлы (`and/or/combine/end`) выполняются inline и публикуют выходы немедленно.
5. **Исполнение узла.** Каждый agent-узел = отдельная OMP-сессия с построенным
   промптом (§7); cwd = worktree run (T5.6); выходы пишутся в run-store.
6. **Проверка выходов.** Исполнитель проверяет наличие/валидность объявленных
   выходов (`md`/`json`); `verdict`-выход парсится, определяя `when: blocking|clean`.
7. **Артефакты.** Выходы, логи сессии, `diff.patch` worktree, session-ref пишутся в
   store и регистрируются в `artifacts` (§9).
8. **События.** Каждый переход шага/доставка провода/гейт пишется в `run_events`
   (`step/artifact/approval/loop/warning` + существующие `status/progress/done`) (§10).
9. **Human gate.** Узел с `config.approve` (V23) останавливает run в `needs-you`,
   пишет `approval` event; ответ человека (`approve|reject`) продолжает/завершает (§8).
10. **Loop.** Провода цикла доставляются до бюджета (`maxCycles`), при исчерпании —
    `onExhausted: clean|gate`; каждый визит — новый `node_execution_id` (§6.4).
11. **Терминация.** `end` с полученным `result` → run `done`; ошибка узла/сессии →
    `failed`; отмена/пауза человека → `cancelled`/`paused`; тишина без `end` —
    `failed` c `QUIESCED_WITHOUT_END` (§6.5).
12. **Inspect.** `GET /api/runs/:id` (+ `steps`, `events`, `artifacts`), web Run detail
    (Activity/Changes) и CLI (опциональный follow-up) показывают timeline, выходы,
    логи и diff — всё из БД, без «живого» WebSocket (polling 3 s, D3).

Один и тот же executor исполняет и **prompt-only run** (без `workflowId`): в памяти
строится синтетический граф `task → agent → end` с промптом run; шаги/события/
timeline появляются и у него (M1-статусы и API не меняются, добавляется inspect).
`mock: true` **не** отключает граф: тот же executor идёт по snapshot, но каждая
сессия узла идёт через `MockEngineAdapter` (детерминированно, без OMP) — так
M2 e2e-тесты и демо работают без установленного `omp`.

## 3. Границы M2

**M2.0 — «workflow исполняется и его можно inspect» (happy path):**
`task → agent → agent → … → end`, acyclic, `and/or/combine`, OMP-сессии, выходы и
артефакты, шаги/события, worktree на run, cancel; без циклов и human-gate в первом
демо.

**M2.1 — «настоящий workflow»:** циклы с бюджетами, `onExhausted: clean|gate`,
verdict-ветки (`when`), human `approve`-гейты, pause/resume/answer, resume после
рестарта (`OMP --restore`), изоляция worktree для параллельных run.

**Явно вне M2 (не «заглушки», а отказ на preflight с `422 issues`):**

- `script`-узлы (child-process runtime, params/mock/timeout) — отдельный тикет;
- сессии (`template.sessions`, V25–V30) и fan-out/`expands`/декомпозиция;
- `roleReview` (V31), ask-формы агентов (T1.6b), memory/MCP/скиллы;
- workspace-run (multi-repo), worktree fan-out, task sources;
- chat, schedules, workflow editor, PR-создание/merge, labels/telemetry, hosted/auth;
- авто-ретраи провайдеров и backoff (M2: fail fast; retry = новый run);
- распределённый executor/шаги-lease/Temporal (ADR 0002);
- WebSocket/SSE (polling), real-time token streaming.

Граф с любой неподдерживаемой фичей **не запускается**: create отвечает
`422 UNPROCESSABLE` с `issues[]` (существующий конверт T3.4), называя фичу и узел.

## 4. Контракты данных (M2, аддитивно)

### 4.1 Миграция `0008_workflow_runs` (номер `0008` берётся, только если T5.1b-2 не
добавил свою миграцию; если добавил — следующий свободный, перенумеровать при мерже)

| таблица | изменение | зачем |
|---|---|---|
| `runs` | `project_id TEXT NULL` (без FK, **D-M2-7 frozen, known gap**; правила удаления — позже отдельной миграцией) | контекст/worktree |
| `runs` | `workflow_id TEXT NULL` (без FK, provenance, **D-M2-7**) | показать, из какого workflow |
| `runs` | `graph_snapshot JSONB NULL` | исполняемый граф (immutable) |
| `runs` | `workdir_path TEXT NULL` (DB-internal) | worktree/copy для run; не в `RunDto` |
| `runs` | `graph_snapshot_hash` уже есть (0006) — заполняется `sha256(canonical JSON)` | frozen plan hash |
| `pipeline_steps` | `cycle INTEGER NOT NULL DEFAULT 0` + `CHECK (cycle >= 0)` (**D-M2-6**) | визит цикла |
| `pipeline_steps` | state CHECK += `cancelled` (**D-M2-6**) | отмена не равна `failed`/`skipped` |
| `artifacts` | `attempt INTEGER NOT NULL DEFAULT 0` (**D-M2-6**) | различать артефакты попыток одного шага |

Fresh-миграция до последней и upgrade «предыдущая → новая» тесты обязательны (номера
фиксируются при мерже, если T5.1b-2 займёт 0008); `runs`-колонки nullable, старые
строки не мигрируются (prompt-only runы остаются валидными).

### 4.2 `run_events` — расширение словаря (без миграции, JSONB payload)

Расширение словаря — **часть контрактной работы T5.5a** (чтобы T5.5c писал уже
типизированные события, а не untyped JSON). T3.9 добавляет только read-API и
payload-полировку; producer не зависит от consumer.

`RUN_EVENT_TYPES` += `step | artifact | approval | loop | warning`. Payload-схемы
(контракт `packages/contracts/src/run-event.ts`, `payload` остаётся JSONB):

| type | payload |
|---|---|
| `step` | `{nodeId, nodeExecutionId, kind, state: "pending" / "running" / "done" / "failed" / "skipped" / "cancelled", attempt, cycle, message?, startedAt?, finishedAt?}` |
| `artifact` | `{artifactId, nodeExecutionId?, kind, byteSize, sha256}` |
| `approval` | `{nodeId, nodeExecutionId, kind: "node-approval" / "loop-exhausted", question, options: ["approve","reject"], answer?: "approve" / "reject", feedback?}` |
| `loop` | `{wireId, fromNode, toNode, cycle, maxCycles, decision: "delivered" / "exhausted"}` |
| `warning` | `{code: "QUIESCED_WITHOUT_END" / "MISSING_OUTPUT" / …, message, nodeId?}` |

Существующие `created/started/status/progress/done` не меняются. `nodeExecutionId`
обязателен для `step` и `approval`; у `artifact` он optional — run-level артефакты
(`task.md`, `diff.patch`) пишутся с `null`, node-артефакты — с id шага.
`sequence` gap-free на run (appendNext уже ретраит гонку `(run_id, sequence)` —
исполнитель пишет из параллельных волокон).

### 4.3 Wire-контракты (аддитивные)

```ts
// CreateRunInputSchema (M2): prompt-only поведение сохраняется
{ prompt: NonEmptyString, mock?: boolean,
  workflowId?: WorkflowId,   // граф; project берётся из workflow
  projectId?: ProjectId }    // для prompt-only: worktree/контекст

// RunDtoSchema (M2): только новые optional-поля, остальное заморожено M1
{ id, prompt, status, createdAt, updatedAt, startedAt?, finishedAt?,
  workflowId?, projectId?, engine?: "mock"|"omp" }

// StepDtoSchema — внутренние lease-поля НЕ выходят наружу
{ id, runId, nodeExecutionId, nodeId: string|null, state, attempt, cycle,
  availableAt, createdAt, updatedAt }

// ArtifactDtoSchema
{ id, runId, nodeExecutionId: string|null, kind, mediaType?, byteSize,
  sha256, attempt, createdAt }

// AnswerInputSchema
{ nodeExecutionId: NonEmptyString, decision: "approve"|"reject", feedback?: string }
```

### 4.4 API endpoints M2

| method + path | success | failures |
|---|---|---|
| `POST /api/runs` (+`workflowId`/`projectId`) | **201** `RunDto` | 400 decode; 404 project/workflow; **422** unsupported feature/invalid graph `{code:"UNPROCESSABLE", issues[]}`; 422 OMP unavailable (существующий) |
| `GET /api/runs/:id` | **200** `RunDto` | 404 |
| `GET /api/runs/:id/steps` | **200** `StepDto[]` (oldest-first `created_at, id`) | 404 run |
| `GET /api/runs/:id/events?after=<seq>&limit=<1..200>` | **200** `RunEventDto[]` (`sequence ASC`; default limit 50) | 400 decode; 404 run |
| `GET /api/runs/:id/artifacts` | **200** `ArtifactDto[]` (newest-first) | 404 run |
| `GET /api/runs/:id/artifacts/:artifactId/content` | **200** bytes, `Content-Type`, `Content-Length`, `X-Worca-Sha256` | 404 run/artifact; missing bytes — 404 в v0 (410 зарезервирован для retention) |
| `POST /api/runs/:id/answer` | **200** `RunDto` (`needs-you → working`) | 404 run; **409** gate неизвестен/уже отвечен/не ждёт (`CONFLICT`, D-M2-4); 400 decode |
| `POST /api/runs/:id/pause` | **200** `RunDto` (`starting / working / needs-you → paused`) | 404; **409** если run не running (D-M2-4) |
| `POST /api/runs/:id/resume` | **200** `RunDto` (`paused / interrupted → working`) | 404; **409** если run не paused/interrupted (D-M2-4) |
| `POST /api/runs/:id/cancel` | **200** `RunDto` (D2) | 404; 409 (существующий) |

Все — поверх T3.1 foundation (`x-request-id`, envelope). `steps/events/artifacts` —
read-only, авторизация M2 не вводится.

## 5. План исполнения

### 5.1 Snapshot и preflight (create)

1. `workflowId` → `workflows.findById` → `GraphTemplate` (canonical JSON).
2. **Резолв портов**: `AgentRegistry` (T5.5b) для keyed-узлов + flow-порты для
   `task/end/and/or/combine`; `validateGraph(snapshot, portsFn)` должен быть `ok`
   (иначе 422 `issues[]`; сюда входят V4/V10, которые HTTP-validate без реестра
   сегодня не проверяет).
3. **Preflight M2**: запрещены `script`-узлы, непустой `template.sessions`,
   `config.roleReview`, `expands`-порты, ask-формы, workspace-фан-аут. Ответ 422 с
   `issues: [{code:"UNSUPPORTED_FEATURE", message, nodeId?}]`.
4. Snapshot сохраняется в `runs.graph_snapshot`, hash — в `graph_snapshot_hash`;
   `projectId`/`workflowId` — в run. Workflow, изменённый после create, не влияет на run.
5. `mock:true` — тот же executor исполняет snapshot, но сессии узлов идут через
   mock-adapter; без `workflowId` — синтетический граф `task → agent → end` (в памяти,
   `graph_snapshot` не пишется).

### 5.2 Материализация шагов (start)

Перед первой волной исполнитель создаёт `pipeline_steps` для **всех** узлов:
`state=pending`, `attempt=0`, `cycle=0`, `node_execution_id='<nodeId>@0'`,
`available_at=now`. Порядок создания — `launchOrder` (детерминированный
топологический порядок конденсации, ties по min node id). Для циклов новые шаги
визитов создаются в момент решения о следующем визите (§6.4).

## 6. Планировщик

### 6.1 Готовность узла по kind

Каждый входной провод имеет состояние доставки: `waiting | delivered | not-fired`
(`not-fired` = источник завершился, но его условие `when` не выполнено, ветка не
выбрана, или вход необязателен и не пришёл). Узел обрабатывается, когда **все его
входы решены** (не `waiting`):

| kind | готовность | действие при невыполнимом required-входе |
|---|---|---|
| `task` | волна 0 (один раз) | — (V20 гарантирует один task) |
| `agent` | все входы решены; каждый `required` — `delivered`; synthetic `await` — бюджет цикла решён | невыполнимый required → `skipped` (ветка не выбрана), выходы `not-fired` |
| `end` | `result` доставлен | — (V21 гарантирует провод) |
| `and` | все `in1..inN` решены; все `delivered` → fire; любой `not-fired` → `skipped` | skip |
| `or` | любой вход `delivered`; выбирается **первый доставленный в порядке объявления проводов** (детерминированно); остальные → `not-fired` | все `not-fired` → `skipped` |
| `combine` | все входы решены; все `delivered` → fire (конкатенация) | любой `not-fired` → `skipped` |
| `script` | — | preflight запрещает (§3) |

`or`/`combine` без доставленных/полных входов не «висят»: по мере решения входов
узел либо срабатывает, либо скипается; downstream получает `not-fired` и решение
распространяется дальше по тем же правилам.

### 6.2 Условия выходов (`when`) и verdict

- `when: "always"` (default) — выход fires при `done` узла.
- `when: "blocking"` — fires только если verdict-выход узла содержит blocking
  (severity `critical|major`; неизвестная severity = `major` — legacy-правило).
- `when: "clean"` — fires только если blocking-нет.
- Verdict-порт: agent-meta `verdict: true` → узел обязан записать `verdict.json`
  (`{issues:[{severity,title,detail,location}],summary}`); нет файла/битый JSON →
  шаг `failed` (`MISSING_OUTPUT`/`INVALID_VERDICT`).
- `when`-условие вычисляется только для outputs с непустым `when`; выходы без
  условия всегда fires. Провод из `not-fired` выхода не доставляется.
- Хелперы `hasBlocking`/`normalizeSeverity` переносятся в `packages/domain`
  (сейчас в legacy; T5.5d), чтобы исполнитель и будущий валидатор читали одно.

### 6.3 Волны, порядок, параллельность

- Волна обходит `launchOrder` один раз; готовый узел fires в своём слоте; flow-узлы
  inline, публикация выходов немедленно может сделать готовыми более поздние слоты
  в этой же волне; ранние слоты внутри волны не пересматриваются. Волны
  повторяются, пока есть прогресс.
- **Параллельность:** только `agent`-узлы; `WORCA_EXECUTOR_MAX_PARALLEL` (default
  **1**, 1–8) — стоимость OMP важнее скорости в M2; dispatch в порядке `launchOrder`.
- **Детерминизм:** при одинаковых snapshot/выходах порядок вызовов одинаков;
  тесты фиксируют последовательность `step`-событий.
- Узел, уже выполняющийся, повторно не запускается; готовность, достигнутая во время
  выполнения, даёт ровно один повторный fire после завершения.

### 6.4 Циклы

- **Loop wire** = провод внутри нетривиального SCC (или self-wire), источник —
  выход с `when:"blocking"` (legacy-классификация; в domain уже есть `classifyLoops`).
- **Бюджет** = `wire.config.maxCycles ?? DEFAULT_MAX_CYCLES (3)`; валидатор V13
  гарантирует легальность.
- **Визит:** доставка по loop wire узлу, который в текущем цикле уже исполнялся,
  означает следующий визит: `cycle+1`, новый `node_execution_id` (`<nodeId>@<cycle>`),
  новый `pipeline_steps` row (`pending`, `attempt=0`); входы, помеченные `loop:true`,
  передают свежее значение, остальные — обычная доставка.
- **`await`** (synthetic, `AWAIT_PORT_ID`): keyed-узел с `await`-входом ждёт решения
  бюджета цикла (доставка исчерпана/ветка закрыта), затем fires; без `await` узел
  fires по первым доставленным входам (см. §6.1).
- **Исчерпание бюджета:** если доставка превысила бы `maxCycles`:
  - `onExhausted: "clean"` (в M2 это и default, если ключ не задан — **D-M2-2
    frozen**; legacy default — `gate`) → выход цикла закрыт:
    доставка не происходит, downstream получает `not-fired`, `loop` event
    `decision:"exhausted"`;
  - `onExhausted: "gate"` → run `needs-you`, `approval` event
    `kind:"loop-exhausted"` (`{wireId, cycle, maxCycles}`); `approve` — бюджет +1
    цикл и продолжение; `reject` (feedback) — как `clean`, feedback сохраняется
    артефактом; `cancel` — run cancelled.
- **Завершение цикла** определяется планировщиком: когда все loop-провода решены и
  downstream вне цикла решён; отдельного «loop done» статуса нет.
- Визиты и бюджеты восстанавливаются из `pipeline_steps` (`cycle` max per node) и
  `loop`-событий при resume (§11).

### 6.5 Терминация и quiescence

- `end` получил `result` → run `done`; `result` сохраняется артефактом.
- Первый `failed` шага (сессия/выход/verdict) → run `failed`; остальные running
  сессии abort, pending-шаги → `skipped`.
- Нет running-шагов, нет готовых узлов, `end` не достигнут → run **`failed`**,
  `warning` event `QUIESCED_WITHOUT_END` со списком неудовлетворённых узлов + артефакт
  с причиной. Осознанное отличие от legacy (там `done` с warning) — **D-M2-1 frozen**.
- Пока есть running-шаги, run остаётся `working`; таймаут шага —
  `WORCA_EXECUTOR_STEP_TIMEOUT` (по умолчанию нет; ограничение задаёт
  `WORCA_OMP_MAX_TIME` у адаптера).

## 7. Промпт одного узла

Промпт собирается **чистой функцией** (юнит-тесты на байтовую стабильность) и
отправляется одной OMP-сессией (`omp --mode rpc`, prompt message). Секции строго в
этом порядке:

```
<agent body: agents/<key>.md, единожды>

## Workflow context
Run: <runId> · workflow: <name> · node: <key> (<displayName>)
Cycle: <cycle> · attempt: <attempt> · working dir: <worktree path>

## Original request
<runs.prompt полностью>

## What to do
<1–2 строки generic runner-инструкции по runnerType (не повторяет body):
"You are a verifier…" / "You are a pipeline agent…">

## Upstream input
- **<portId>** (<type>) -> <absolute path в run-store>
- **<portId>** (<type>) -> <absolute path>   (loop: свежее значение помечено "loop")

## Upstream digest         (опционально, ≤500 символов на вход; md/json)
- <node key> (<portId>): <первые 500 символов>

## Ports (this run)
### Inputs
- **<portId>** (<type>) -> <path>   | "- (none — work from the request above)"
### Outputs
- Write **<portId>** to: <absolute path>
- Write the **verdict** JSON to: <path>     (если verdict)

## Loop                          (только cycle > 0 / loop-входы)
Revision <cycle>; предыдущие значения — по путям loop-входов; бюджет: <oсталось>.
```

Правила:

- Промпт не содержит секретов, env, ключей провайдеров; пути абсолютные; ничего не
  инлайнится сверх `Original request` и digest-лимита. `## Original request`
  присутствует **всегда** (**D-M2-5 frozen**), у всех agent-узлов.
- Выходы аллоцируются до сессии: `runs/<runId>/nodes/<nodeExecutionId>/<portId>.<md|json|txt>`
  (`void` — без файла; `json` — валидный JSON после сессии; `verdict` — отдельный
  файл). Кастомные `filename`/`store` из agent-meta в M2 **не используются**
  (gap: шаблоны имён — M3).
- Агент без `.md`-body или неизвестный `key` → preflight 422 (`AgentRegistry`,
  §5.1); на исполнении это уже невозможно.
- Отсутствие/невалидность обязательного выхода после `done` сессии → шаг `failed`
  (`MISSING_OUTPUT`/`INVALID_OUTPUT`), run `failed`.

## 8. Human approval gates

M2 поддерживает **`config.approve` на agent-узле** (V23: `{kind:"plan", port:"<md
output>"}` — план показать человеку до продолжения). Ask-формы агентов — вне M2.

- Когда шаг, несущий `approve`, завершил выход `port`, исполнитель пишет `approval`
  event (`kind:"node-approval"`, `question` = путь к артефакту плана, options
  approve/reject) и переводит run `working → needs-you` (домен: `ask`).
- Сессия узла к этому моменту закрыта; шаг остаётся `running` (до решения). Pending
  узлы не стартуют, пока run не `working`.
- `POST /api/runs/:id/answer` `{nodeExecutionId, decision, feedback?}`:
  `needs-you → working` (домен: `answer`), `approval` event с `answer`;
  `approve` → шаг `done`, планировщик продолжает;
  `reject` → шаг `failed` (`REJECTED`), run `failed`, feedback сохраняется
  артефактом (`approval-feedback.md`) — повторный прогон = retry нового run (§11).
- Ответ доставляется живому исполнителю in-memory waiter-ом. Если executor уже не
  жив (рестарт процесса — run при этом остаётся `needs-you`, §11.2 его не трогает),
  endpoint сначала пишет transition и `approval`-событие, затем
  `ExecutionBackend.start` поднимает executor, который читает последний
  `approval`-ответ из `run_events` и продолжает с того же шага.
- Loop-исчерпание использует ту же таблицу (`kind:"loop-exhausted"`, §6.4).
- Таймаута ответа в M2 нет: `needs-you` может висеть долго; recovery его не трогает
  (`needs-you` — не stale live-статус).

## 9. Артефакты и хранилище

Отдельного storage-service в коде нет — T5.5e вводит минимальный `ArtifactStore`
(local FS, интерфейс в `packages/execution`; memory-реализация для тестов).

Layout (root `WORCA_STORE_DIR`, default `~/.worca/store`):

```
runs/<runId>/
  task.md                               # task-узел (run-level, node_execution_id=null)
  diff.patch                            # git diff worktree (run-level)
  nodes/<nodeExecutionId>/
    <portId>.md|.json|.txt              # выходы
    verdict.json
    stdout.log                          # log-события сессии (bounded 2 MiB, обрезка с маркером)
    session.json                        # OMP session ref (id/file) — для resume
  events/…                              # не нужно: timeline в run_events
```

- `storage_ref` = POSIX-путь **относительно** store root (`runs/<id>/…`), никогда не
  абсолютный, без `..`; content-endpoint резолвит его и отказывает на traversal.
- `artifacts.kind`: `task|output|verdict|log|diff|session|approval-feedback`.
  `byte_size`/`sha256` считаются при записи; строки immutable (append-only).
- Захват: выходы — сразу после шага; `stdout.log` — из буферизованных `log`-событий
  адаптера (без streaming-файла); `diff.patch` — `git diff <base>...HEAD` в worktree
  перед cleanup; `session.json` — из `artifact`-события адаптера (session file/id),
  копируется в store (внешний путь не попадает в БД).
- Артефакты удаляются только вместе с run (FK cascade); content-endpoint на
  отсутствующий файл — `404` в v0 (`410` зарезервирован для retention, чтобы отличить удалённый файл от неизвестной строки).

**Status (T5.5e, PR #57):** local-FS `ArtifactStore` (`WORCA_STORE_DIR`, default
`~/.worca/store`), relative `storage_ref`, atomic writes + sha256/size, traversal
refusal; node outputs/verdict/stdout.log (2 MiB bound)/session.json and run-level
task.md/diff.patch (git worktree + baseRef only) captured; `GET /api/runs/:id/artifacts`
and `.../:artifactId/content` (Content-Type/Content-Disposition/X-Worca-Sha256,
404 unknown/foreign). The store adds an `<attempt>` directory segment under
`nodes/<nodeExecutionId>/` (immutability per attempt); the CLI surface is not part
of the frozen M1 table (documented gap in `docs/domain/artifacts.md`).

## 10. События и timeline

- `run_events` — единственный источник timeline; `pipeline_steps` — денормализованный
  снимок состояния для быстрых списков/`GET steps`.
- Пишет исполнитель через `RunStatusWriter.record` (один writer статуса) и
  `RunEventsRepository.appendNext` (sequence gap-free, ретрай гонки); параллельные
  волокна могут писать конкурентно.
- Обязательные события на один agent-шаг: `step running` → (`artifact` по мере
  готовности выходов) → `step done|failed|cancelled`, плюс `status` при переходах
  run и `done` при терминале. Flow-узлы: только `step` (running/done/skipped).
- `GET /api/runs/:id/events` отдаёт по `sequence ASC`, фильтр `after`/`limit`
  (1–200, default 50) — polling UI/CLI; 404 на неизвестный run.
  **Реализовано в T3.9** (read-API через `RunEventsRepository.listByRunPage`;
  `RunEventDto` без внутреннего `schemaVersion`); WS/UI — T3.5/T6.2c.
- Идемпотентность: `eventId` уникален; повторная запись того же события (retry
  после ошибки записи) невозможна по `event_id`, повторный шаг пишет новое событие с
  новым `nodeExecutionId`/`attempt`.

## 11. Failure / retry / cancel / pause / resume

### 11.1 Состояния шага (таблица переходов)

`pending → running → done | failed | cancelled`; `pending → skipped` (ветка не
выбрана, run отменён/упал); `running → pending` (pause); `running → failed`
(ошибка/выход/verdict/reject); `running → cancelled` (run cancel).
Recovery-переходы (только при resume из сохранённых шагов, §11.2):
`done → pending` — если обязательный артефакт шага исчез из store;
`failed → pending` — никогда (failed-шаг терминален для run, повтор = новый run);
`skipped/cancelled` — остаются как есть.
`attempt` инкрементируется при повторном запуске шага после `pending`-возврата
(pause → resume, recovery-возврат) **или** при resume после рестарта — **кроме**
успешного OMP `--restore`/`--resume`, который продолжает ту же попытку (в этом
случае `attempt` не меняется; событие `step running` несёт тот же attempt). В M2
failed-шаг не ретраится автоматически.

### 11.2 Run-level

- **Fail fast:** первый `failed` шага → run `failed`; abort всех running-сессий;
  pending → `skipped`; артефакты/логи сохраняются.
- **Cancel:** `POST cancel` (D2) → writer transition + `backend.cancel`; running
  step → `cancelled`, pending → `skipped`; run `cancelled`.
- **Pause:** `POST pause` → run `paused`; текущие сессии abort'ятся, running-шаги →
  `pending` (attempt без изменений, событие `step` с `message:"paused"`); resume →
  run `working`, планировщик перезапускает pending; если у шага есть `session.json` и
  адаптер умеет resume — OMP `--restore`/`--resume` best-effort, иначе свежая
  попытка (`attempt+1`). Пауза в `needs-you` не отменяет ожидающий approval: шаг
  остаётся `running` (сессии нет), `resume` поднимает executor, который видит
  неотвеченный `approval` и снова переводит run в `needs-you` без перезапуска узла.
- **Resume после рестарта:** startup-recovery (T5.1b-2) переводит stale live-run в
  `interrupted`; `POST resume` поднимает executor, который строит состояние из
  `pipeline_steps`: `done/failed/skipped/cancelled` сохраняются, `running` → `pending`;
  циклы восстанавливаются по `cycle`; затем обычные волны. Недостающие артефакты
  (файл удалён) → шаг `pending` с `attempt+1`.
- **Retry run:** только как **новый run** (тот же snapshot/prompt по желанию
  клиента; `POST /api/runs`), старый run immutable. In-place retry узла — вне M2.

## 12. Worktree-per-run (T5.6)

- Перед первой волной (`runs.project_id` задан): `WorktreeService.prepare(run)`:
  - git-проект: `git worktree add <WORCA_WORKTREES_DIR>/<runId> -b worca/<runId>`
    от `projects.workspace_path` (HEAD); cwd всех agent-сессий = этот путь;
  - не-git (или `WORCA_RUN_WORKSPACE_MODE=copy`): копия workspace без `.git`;
  - проекта нет (prompt-only legacy): cwd = существующий `WORCA_OMP_CWD` (M1).
- `runs.workdir_path` пишется при подготовке (DB-internal); resume переиспользует
  тот же путь, если он существует, иначе готовит заново (ветка `worca/<runId>`
  может уже существовать → attach).
- Параллельные run одного проекта — разные worktree, разные ветки; тест: два run
  одновременно не видят файлов друг друга.
- Cleanup (**D-M2-3 frozen**): на `done`/`cancelled` — worktree удаляется после захвата
  `diff.patch` и выходов (ветка остаётся); на `failed` — сохраняется для разбора;
  `WORCA_KEEP_WORKTREES=1` отключает удаление. Resume не теряет worktree. Non-durable
  window: краш оставляет worktree/run-store; recovery переводит run в `interrupted`,
  resume переиспользует worktree, startup-sweep (best-effort) убирает осиротевшие —
  это документируется в `docs/domain/worktree.md`.
- Никаких записей в `projects.workspace_path` (главный checkout) — инвариант.

## 13. Интеграции с тикетами в работе

- **T5.3 guardrails (in flight):** компилятор отдаёт `OmpConfig` (tools/approval/
  extraArgs) для run/узла; исполнитель **не** компилирует политики сам — получает
  готовый `OmpConfig` через существующий seam `EngineRequest.config`
  (`ompConfigForRun` → расширяется профилем) и передаёт его в каждую сессию узла.
  Acceptance T5.5c: если профиль задан, все сессии узлов получают один и тот же
  скомпилированный config; без профиля — env-defaults M1.
- **T5.1b-2 outbox/recovery (in flight):** create/dispatch идёт через
  outbox-dispatcher, который вызывает `ExecutionBackend.start` (исполнитель
  идемпотентен по run id); recovery переводит stale live → `interrupted` и
  запускает `ExecutionBackend.start` для recovery-кандидатов. M2-исполнитель
  однопроцессный: шаговые lease-колонки (`lease_owner/until`) **не используются**
  (распределённый executor — позже); это фиксируется как assumption, чтобы не
  изобретать конкурирующий claim-протокол.
- **T5.2b OMP wiring:** одна OMP-сессия на шаг вместо одной на run; `per-run
  session dir` остаётся, но узлы пишут в `nodes/<nodeExecutionId>/` (session ref —
  артефакт); `ompConfigForRun` получает `cwd=workdir` и (опционально) `restore`.
- **T3.4 workflows API:** preflight create использует тот же `inspectGraph` seam;
  при наличии реестра `POST /api/workflows/validate` может принимать registry-порты
  (follow-up T5.5b, не блокирует).

## 14. Инварианты (тестируемые)

1. Исполняется **только** `graph_snapshot` run; правка workflow после create ничего
   не меняет (тест: два run из одного workflow, разные версии графа).
2. Ни один узел не срабатывает, пока все его входы не решены (§6.1), и ни один не
   срабатывает дважды в одном цикле без loop-доставки.
3. Один шаг на `(runId, nodeExecutionId)`; retry меняет `attempt`, не создаёт второй
   шаг; loop-визит создаёт новый `nodeExecutionId`.
4. `pipeline_steps` и `run_events` не расходятся: каждое терминальное состояние шага
   имеет ровно одно `step`-событие; `sequence` gap-free.
5. Run не переходит в терминальный статус, пока есть `running` шаг (кроме
   cancel); terminal — неизменяем (домен).
6. `needs-you` возможен только при ожидающем approval/loop-gate; `answer` —
   только для известного `nodeExecutionId`, который ждёт.
7. Выходы валидируются: `json` парсится, `verdict` парсится, missing required output
   → `failed`, не молчаливый успех.
8. Ни один run не пишет в `projects.workspace_path`; два параллельных run изолированы
   worktree.
9. Артефакты immutable; `storage_ref` всегда внутри store root; content-endpoint не
   отдаёт файлы вне root.
10. Пустой/неподдерживаемый граф не стартует: create 422 с `issues[]`, run не создан.

## 15. Приёмочные критерии

**E2E-сценарий:** проект `demo` с workflow `task → planner(agent) → implementer(agent) →
end`, agents-реестр с `planner` и `implementer`. Приёмочный прогон — на **живом OMP**
(локально/вручную, как T5.2 smoke); CI-вариант того же сценария идёт с mock-adapter
(T5.5c acceptance: «Тот же граф под `mock:true`») и не требует установленного `omp`.
Live-OMP smoke остаётся opt-in (`WORCA_OMP_SMOKE=1`).

### 15.1 M2.0 — обязательные (happy path)

- [ ] `POST /api/runs {prompt, workflowId}` → 201 `waiting`; `runs.graph_snapshot` и
  `graph_snapshot_hash` заполнены; steps созданы (4 узла: task/planner/implementer/end,
  `node_execution_id` = `<nodeId>@0`).
- [ ] OMP получает **две** сессии (planner, implementer; task — без сессии), каждая с
  cwd = worktree run; после завершения run — `done`, `end.result` — артефакт, `task.md`,
  `planner.out.md`, `implementer.out.md`, per-node `stdout.log` и `session.json`
  (OMP session ref, по одному на сессию), `diff.patch` в store и зарегистрированы
  в `artifacts` (`session.json` — kind `session`, `node_execution_id` = шаг).
- [ ] `GET /api/runs/:id/steps` — 4 шага `done` в порядке `created_at,id`;
  `GET /events` — timeline с `step`-событиями и gap-free `sequence`;
  `GET /artifacts` — все артефакты с `byte_size`/`sha256`;
  content-endpoint отдаёт байты, совпадающие с `sha256`.
- [ ] Web `/runs/:id` показывает Activity (шаги/время), Changes (diff), артефакты и
  полный prompt; polling 3 s останавливается на терминале; a11y: `aria-live` на
  смене шага, keyboard-доступ к артефактам/вкладкам.
- [ ] `POST /api/runs/:id/cancel` во время planner-шага → run `cancelled`, шаг
  `cancelled`, remaining `skipped`, OMP-процесс завершён, артефакты сохранены.
- [ ] Граф с `script`-узлом → 422 `UNSUPPORTED_FEATURE` с `nodeId`; run не создан.
- [ ] Второй параллельный run того же проекта получает отдельный worktree; файлы
  первого run не видны второму.

### 15.2 M2.1 — расширение (циклы, гейты, resume)

- [ ] Restart: убить процесс во время implementer-шага → recovery переводит run в
  `interrupted`; `POST resume` продолжает с `pending` шага (attempt+1 или OMP
  restore), run доходит до `done`.
- [ ] Цикл: `planner → reviewer(blocking) → planner` с `maxCycles=2`: две доставки,
  затем `loop exhausted`; `gate` → `needs-you` + approve добавляет **один** цикл
  (третья доставка — это и есть gate-семантика §6.4, не ошибка); reject/`clean` →
  выход из цикла.
- [ ] Approval: `approve` на planner → `needs-you` с вопросом; approve → `working` и
  продолжение; reject → `failed`, feedback-артефакт; повторный `POST answer` → 409.

## 16. Тикеты (TICKETS-ready)

Правило репозитория: L дробить. Поэтому **T5.5 (L)** разбит на `T5.5a…e`; остальные
ID — из запроса Lead. Размеры/зависимости — ниже.

### T5.5a — Workflow-run activation: контракты, snapshot, steps, preflight (M)

**Scope:** `packages/contracts/src/{run,workflow,step,artifact,run-event}.ts`;
миграция `0008_workflow_runs`; `packages/db/src/{runs,migrations,steps,artifacts}*`;
`apps/server/src/application/runs.ts`, `api/runs.ts`; `docs/db`, `docs/api`.

**Acceptance criteria**
- [ ] `CreateRunInput` принимает `workflowId?`/`projectId?`; prompt-only поведение
  не меняется (M1-тесты зелёные); `RunDto` получает optional
  `workflowId/projectId/engine` (аддитивно).
- [ ] Миграция 0008: колонки `runs.project_id/workflow_id/graph_snapshot/workdir_path`,
  `pipeline_steps.cycle`, state `cancelled`, `artifacts.attempt`; fresh 0001→0008 и
  upgrade 0007→0008; старые runы валидны.
- [ ] create с `workflowId`: 404 неизвестный workflow; 422 с `issues[]` на
  invalid graph/unsupported feature (`script`, sessions, roleReview, expands, ask);
  snapshot+hash сохранены; project выведен из workflow. create с `projectId` без
  workflow: 404 неизвестный project; без обоих — prompt-only как в M1.
- [ ] `GET /api/runs/:id/steps` → `StepDto[]` oldest-first, 404 неизвестный run;
  lease-поля не утекают; unique `(run_id, node_execution_id)` из T2.4 соблюдается.
- [ ] `RUN_EVENT_TYPES` расширен до `step/artifact/approval/loop/warning` с
  payload-схемами (§4.2), чтобы T5.5c сразу писал типизированные события.

**Evidence:** миграционные/репозиторные/route-тесты, contract-тесты, `docs/db/steps-artifacts.md`
+ `docs/api/RUNS.md`, `pnpm verify`, review-change, Sych.

**Deps / write scope:** Deps T3.2, T3.4, T2.4, T5.5b (port resolution в preflight).
Scope `packages/contracts/src/*`, `packages/db/src/*`, `apps/server/src/*`, `docs/db/*`,
`docs/api/*`.

### T5.5b — Agent registry v0 + flow ports (S)

**Scope:** `packages/execution/src/agent-registry.ts` (+ flow ports), `packages/domain/src/graph/flow-ports.ts`,
`packages/contracts/src/*` (если нужен тип `RegistryPorts`), tests, `docs/domain/*`.

**Acceptance criteria**
- [ ] `AgentRegistry` грузит `*.md` + `*.meta.json` из `WORCA_AGENTS_DIR` через
  существующий `normalizeAgentMeta`; отдаёт `key → {ports, body, displayName,
  runnerType, verdict, sideEffect}`; битый sidecar/дубль key — типизированная
  ошибка с путём, не падение.
- [ ] `flowPorts(node)` — single source для executor и валидатора: `task` out `task`
  (`md`); `end` in `result` (`any`); `and/or/combine` in `in1..inN` (`md`), out `out`
  (`md`); arity из `config.arity` (2–8). Типы сверяются с legacy-портами оракула в
  parity-фикстуре (расхождение — фиксируется в тикете, не «на глаз»).
- [ ] `portsFn` из реестра + flow-портов: `validateGraph(snapshot, portsFn)` даёт
  те же V4/V10, что baseline-оракул (фикстуры T1.4c/T1.11), и не падает на
  неизвестном key.
- [ ] Registry — Effect-сервис с memory-реализацией для тестов; никакой сети/Fs в
  чистой части (loader — отдельный слой).

**Evidence:** unit-тесты loader/normalize, parity-фикстуры validateGraph с реестром,
docs `docs/domain/agent-registry.md`, verify/review/Sych.

**Deps / write scope:** Deps T1.5, T1.6a, T1.7. Scope `packages/execution/src/*`,
`packages/domain/src/graph/*` (+колокейтед `__tests__`), `packages/contracts/src/*`
(если нужен тип портов/реестра), `docs/domain/*`.

### T5.5c — Executor v1: acyclic scheduler + OMP per-node sessions (M)

**Scope:** `packages/execution/src/workflow-executor.ts` + `packages/execution/src/workflow/{scheduler,prompt,agent-session,node-runner,lifecycle,store,outcome}.ts`,
`apps/server` (wiring), tests, `docs/domain/executor.md`.

**Acceptance criteria**
- [x] Готовность/доставка по §6.1–6.2 для acyclic графов; детерминированный
  `launchOrder`; `and/or/combine/task/end`; `when`-выходы и verdict; параллельный
  лимит `WORCA_EXECUTOR_MAX_PARALLEL` (default 1) с детерминированным dispatch.
- [x] Перед первой волной материализуются `pipeline_steps` всех узлов (`pending`,
  cycle 0, `<nodeId>@0`, порядок `launchOrder`); повторный старт не дублирует шаги
  (unique).
- [x] Промпт-функция (`buildNodePrompt`) по §7 — pure, байтово-стабильные
  snapshot-тесты; выходы аллоцируются и верифицируются (`json`/`verdict`/missing →
  `failed`).
- [x] Каждый agent-узел = отдельная OMP-сессия (fake engine в тестах): cwd =
  `runs.workdir_path` (fallback `WORCA_OMP_CWD`, если worktree ещё нет/нет проекта);
  `EngineRequest.config` несёт `OmpConfig` (T5.3 seam).
- [x] Маппинг статусов: работа → `working`; успех `end` → `done`; ошибка → `failed`;
  quiescence → `failed` + `warning QUIESCED_WITHOUT_END`; отмена → `cancelled`
  (running step → `cancelled`, pending → `skipped`).
- [x] `step/status/done` события пишутся через `RunStatusWriter.record` и
  `appendNext`; sequence gap-free под параллельными волокнами (тест).
- [x] Idempotent start: повторный `ExecutionBackend.start` для активного run —
  no-op; завершённый — no-op.
- [x] Тот же граф под `mock:true` проходит через тот же executor с mock-adapter:
  одинаковые `pipeline_steps`/`step`-события (кроме engine-specific артефактов) —
  e2e-тесты M2 не требуют установленного `omp`.

**Evidence:** scheduler-юнит-тесты (таблица готовности/веток/verdict), prompt-golden,
fake-engine E2E (acyclic), event/step assertions, docs `docs/domain/executor.md`,
verify/review/Sych.

**Deps / write scope:** Deps T5.5a, T5.5b, T5.2b, T5.1b-1. Scope
`packages/execution/src/*`, `apps/server/src/*`, `docs/domain/*`.

**Status (T5.5c, PR #54):** implemented in `packages/execution/src/workflow-executor.ts` +
`workflow/{scheduler,prompt,agent-session,node-runner,lifecycle,store,outcome}.ts`; `docs/domain/executor.md`.
Deviations: pause/resume is the T3.10 seam (no HTTP route yet; M1 approximation, no
OMP `--restore`); `when` helpers still live in the executor (move to domain in T5.5d);
mock:true uses the same executor only when a snapshot exists (prompt-only M1 path
stays single-session); verdict is validated, `or`/`and` gates and output `when`
filters are covered by scheduler tests. Warning codes: `QUIESCED_WITHOUT_END`,
`STEP_FAILED`, `UNSUPPORTED_GRAPH`, `EXECUTOR_CRASHED`.

### T5.5d — Loops + human gates (+ pause/resume/answer wiring) (M)

**Scope:** `packages/execution/src/{loops,approval}.ts`, `packages/domain/src/graph/verdict.ts`
(перенос `hasBlocking`/`normalizeSeverity`), tests, docs.

**Acceptance criteria**
- [ ] Loop wire/бюджеты по §6.4: визиты (`<nodeId>@<cycle>`), `await`, `maxCycles`,
  `onExhausted: clean|gate`, `loop` события; V10/V11-графы исполняются.
- [ ] `verdict`-ветки `when: blocking|clean` с legacy-нормализацией severity
  (unknown → major), тест на blocking/clean/always.
- [ ] `config.approve` gate по §8: `needs-you`, `approval` event, approve продолжает,
  reject → `failed` + feedback-артефакт; loop gate — approve = +1 цикл, reject =
  clean.
- [ ] Pause/resume: pause → running steps `pending`, сессии abort; resume →
  перезапуск (attempt+1) или OMP restore при наличии `session.json`; повторный
  resume — 409 по D-M2-4, executor для run остаётся ровно один (тест).
- [ ] Ответ доставляется waiter-ом; после рестарта — из последнего `approval`-события
  (§8); неизвестный/не ждущий `nodeExecutionId` → 422.
- [ ] Resume из шагов: `done/failed/skipped/cancelled` сохраняются, `running` →
  `pending`, циклы из `cycle` (T5.1b-2 recovery-сценарий end-to-end на fake engine).

**Evidence:** loop/approval/resume unit+integration тесты, fake-engine сценарии,
docs `docs/domain/executor.md`, verify/review/Sych.

**Deps / write scope:** Deps T5.5c, T3.10 (endpoints), T5.1b-2 (recovery mark).
Scope `packages/execution/src/*`, `packages/domain/src/graph/*`, `docs/domain/*`.

### T5.5e — Artifacts + storage v0 + read endpoints (S)

**Scope:** `packages/execution/src/artifact-store.ts`, `apps/server/src/application/artifacts.ts`,
`api/runs.ts` (steps/artifacts/content), tests, docs.

**Acceptance criteria**
- [ ] `ArtifactStore` (local FS, `WORCA_STORE_DIR`): put/read/stat с `sha256`/size;
  path-санитайзинг (traversal/absolute отказ); memory-реализация для тестов.
- [ ] Захват по §9: выходы узлов, `stdout.log` (bounded 2 MiB), `diff.patch`,
  `session.json`, `task.md`, `approval-feedback.md`; `artifacts` row на каждый файл
  (`kind`, `byte_size`, `sha256`, `storage_ref` относительный, `attempt`).
- [ ] `GET /api/runs/:id/artifacts` (newest-first) и `/artifacts/:id/content`
  (`Content-Type`, `Content-Length`, `X-Worca-Sha256`, 404/410; traversal-тест);
  `StepDto`-endpoint из T5.5a остаётся единственным источником шагов.
- [ ] Никаких блобов в БД; удаление run каскадит артефакты (существующий FK).

**Evidence:** store unit-тесты (sha/traversal/bounded log), route-тесты content,
fake-engine E2E артефактов, docs `docs/api/RUNS.md`/`docs/db/steps-artifacts.md`,
verify/review/Sych.

**Deps / write scope:** Deps T5.5a, T5.5c. Хранилище/эндпоинты и все node-артефакты
от T5.6 **не зависят**; `diff.patch` включается, когда T5.6 смержен (до этого
run-level diff-артефакта просто нет — это не блокер тикета). Scope
`packages/execution/src/*`, `apps/server/src/*`, `docs/*`.

### T5.6 — Worktree-per-run isolation (S–M)

**Scope:** `packages/execution/src/worktree.ts`, `apps/server/src/worktree-service.ts`
(или `packages/execution`), миграционные колонки уже в T5.5a, tests, docs.

**Acceptance criteria**
- [ ] git-проект: `git worktree add <root>/<runId>` от `projects.workspace_path`,
  ветка `worca/<shortId>`; cwd OMP = worktree; `runs.workdir_path` заполнен.
- [ ] Два параллельных run одного проекта — разные worktree/ветки; тест изоляции
  (файл одного не виден другому).
- [ ] не-git/`WORCA_RUN_WORKSPACE_MODE=copy` — копия без `.git`; prompt-only run без
  проекта — `WORCA_OMP_CWD` (M1).
- [ ] Resume переиспользует существующий worktree/ветку; cleanup по **D-M2-3 frozen**
  (`diff.patch` захвачен до удаления; на `failed` worktree сохраняется; `WORCA_KEEP_WORKTREES`);
  главный checkout не изменяется.
- [ ] Non-durable window задокументирован в `docs/domain/worktree.md`: краш оставляет
  worktree/run-store, recovery → `interrupted`, resume переиспользует, startup-sweep
  best-effort убирает осиротевшие; тест на повторный `prepare` после «краша» (idempotent).
- [ ] Ошибки git (нет repo/HEAD, ветка уже занята, путь worktree существует) —
  типизированные, run `failed` с actionable-сообщением, не дефект.

**Evidence:** изоляция/cleanup/resume тесты на временных git-репозиториях, docs
`docs/domain/worktree.md`, verify/review/Sych.

**Deps / write scope:** Deps T5.5a, T2.2/T3.3 (workspace path). Scope
`packages/execution/src/*`, `apps/server/src/*`, `docs/domain/*`.

### T3.10 — Run control endpoints: pause/resume/answer (M)

**Scope:** `packages/contracts/src/run.ts` (+`AnswerInput`, statuses уже есть),
`apps/server/src/application/runs.ts`, `api/runs.ts`, `packages/execution/src/execution-backend.ts`
(signal payload), tests, docs `docs/api/RUNS.md`.

**Acceptance criteria**
- [ ] `POST pause`: `starting|working|needs-you → paused` (writer, CAS); 404; **409**
  для любого другого статуса, включая уже `paused` (**D-M2-4 frozen**, без 200).
- [ ] `POST resume`: `paused|interrupted → working`; `backend.start` после
  transition; **409** для любого другого статуса, включая повторный resume
  (**D-M2-4 frozen**).
- [ ] `POST answer`: body `{nodeExecutionId, decision, feedback?}`; `needs-you →
  working` (домен `answer`); неизвестный, уже отвеченный или не ждущий
  `nodeExecutionId` → **409** (D-M2-4 frozen, без 422/200); `approval` event с
  ответом; response — `RunDto`.
- [ ] `ExecutionBackend.signal` расширен payload-ом (`pause|resume|answer`);
  неизвестный сигнал — `signal-unsupported`; порт остаётся backend-neutral.
- [ ] Все ответы — T3.1 envelope/request-id; тесты route-level (in-process).

**Evidence:** route-тесты всех кодов, writer/CAS-тесты, docs, verify/review/Sych.

**Deps / write scope:** Deps T3.2, T5.1b-1. Scope `packages/contracts/src/*`,
`packages/execution/src/*`, `apps/server/src/*`, `docs/api/*`.

### T3.9 — Persisted events read API + vocabulary extension (M)

**Scope:** `packages/contracts/src/run-event.ts`, `packages/db/src/run-events-repository.ts`
(если нужен list-фильтр), `apps/server/src/api/runs.ts`, tests, docs.

**Acceptance criteria**
- [ ] Читает словарь, расширенный в T5.5a (§4.2), и не меняет его без
  forward-compatible решения; read-API отдаёт все типы, включая `step/artifact/
  approval/loop/warning`.
- [x] `GET /api/runs/:id/events?after&limit` → `RunEventDto[]` `sequence ASC`,
  `after` exclusive, `limit` 1–200 (default 50), 400 на плохой query, 404 run (T3.9).
- [ ] `nodeExecutionId` присутствует в событиях шага; `sequence` gap-free;
  конкурентная запись (параллельные волокна исполнителя) не теряет события
  (ретрай unique уже есть — тест).
- [ ] События не persist'ят engine wire-форматы и не содержат секретов/промптов
  целиком (payload — только ids/статусы/короткие message).

**Evidence:** contract decode-тесты, route-тесты after/limit/404/400, appendNext-race
тест, docs `docs/api/RUNS.md`, verify/review/Sych.

**Deps / write scope:** Deps T5.1b-1, T5.5c (пишет новые типы). Scope
`packages/contracts/src/*`, `packages/db/src/*`, `apps/server/src/*`, `docs/api/*`.

### T6.2c — Run detail: Activity / Changes / Artifacts / Approval (M)

**Scope:** `apps/web/src/pages/runs/**`, `apps/web/src/modules/runs/**`, тесты
(RTL + Playwright), `docs/design/runs-ui.md` (обновить владельцу дизайна).

**Acceptance criteria**
- [ ] Activity: шаги (`GET steps`) + события (`GET events`) в timeline; state/attempt/
  cycle/время; раскрытие лога/выхода узла (content-endpoint); обновление polling 3 s
  (D3), stop на терминале; `aria-live` на смене состояния шага.
- [ ] Changes: `diff.patch` artifact (monospace, copy/download), пустое состояние
  «No changes yet»; Artifacts: список kind/size/sha + download; ошибки content-
  endpoint (`404` v0; `410` — retention follow-up) — inline, не ломают страницу.
- [ ] **M2.0-часть:** Activity/Changes/Artifacts по пунктам выше — без T3.10.
- [ ] **M2.1-часть (после T3.10):** approval banner при `needs-you` + `approval`
  event: вопрос, Approve/Reject, feedback; `POST answer`; 409/422 — понятные
  сообщения; Pause/Resume кнопки с 409-обработкой; cancel — существующий.
- [ ] Empty/loading/error/partial для каждой секции; keyboard/ARIA по
  `docs/product/definition-of-done.md`; никаких полей вне контрактов.
- [ ] Playwright: M2.0 — шаги → done; M2.1 — approve → done; a11y-проверки для новых
  секций.

**Evidence:** RTL всех состояний, Playwright happy-path+approval, screenshots,
`docs/design/runs-ui.md` update, verify/e2e/review/Sych.

**Deps / write scope:** Deps T3.9, T5.5e, T6.2 (run detail уже сделан в PR #36;
отдельной строки T6.2b в TICKETS.md нет); T3.10 — только для approval/pause-части
(M2.1). Scope `apps/web/src/**`, `e2e/web/**`, `docs/design/*`.

### Обязательность для M2

| тикет | M2.0 (первый E2E) | M2.1 (настоящий workflow) |
|---|---|---|
| T5.5a activation | **required** | required |
| T5.5b registry | **required** | required |
| T5.5c executor acyclic | **required** | required |
| T5.5e artifacts | **required** | required |
| T5.6 worktree | **required** (безопасность реального repo) | required |
| T3.9 events API | **required** (inspect) | required |
| T6.2c UI | **required** для Activity/Changes/Artifacts; approval/pause-часть — с T3.10 (M2.1). CLI-инспекция — optional follow-up | required |
| T5.5d loops+gates | optional | **required** |
| T3.10 pause/resume/answer | optional (нужен только для gates) | **required** |
| resume после рестарта | optional | **required** (поверх T5.1b-2) |

Опциональный follow-up (не нужен M2.0): расширить `worca runs show` шагами/событиями
(CLI-инспекция) — отдельный маленький тикет Epic 4 после T3.9.

## 17. Зафиксированные решения Lead (2026-11-09)

Все прежние открытые вопросы D-M2-1…7 закрыты. Решения обязательны для T5.5a/T5.5c и
всех M2-тикетов; менять их можно только явным решением Lead.

- **D-M2-1 (frozen) — quiescence без `end` = `failed`.** Run обязан закончиться
  определённым терминальным статусом; `done`+warning скрывал бы сломанный граф.
  Вместе с `failed` пишется `warning`-событие со списком неудовлетворённых узлов/выходов
  (payload `{code:"QUIESCED_WITHOUT_END", nodes:[…]}`) и артефакт с причиной.
- **D-M2-2 (frozen) — `onExhausted` default = `clean`.** `gate` применяется только если
  он явно задан в `wire.config.onExhausted`; иначе цикл закрывается без человеческой паузы.
- **D-M2-3 (frozen) — cleanup worktree: keep on failed, remove on done/cancelled.**
  `failed` сохраняет worktree для разбора; `done`/`cancelled` удаляют его после захвата
  `diff.patch` и выходов (ветка остаётся). Retention-политика — позже.
  Non-durable window: при краше процесса worktree/run-store остаются на диске, recovery
  (T5.1b-2) переводит run в `interrupted`; повторный resume переиспользует worktree, а
  осиротевшие worktree удаляются startup-sweep-ом T5.6 (best-effort) или вручную. Это
  документируется в `docs/domain/worktree.md`.
- **D-M2-4 (frozen) — строгий `409`, без идемпотентных `200`.** Незаконный переход
  отвечает `409` конвертом (`CONFLICT`): `pause`, когда run не в `starting|working|needs-you`;
  `resume`, когда run не в `paused|interrupted`; `answer` для неизвестного, уже
  отвеченного или не ждущего `nodeExecutionId` (422 для этих случаев не используется).
  Клиент читает/поллит состояние и принимает решение; «тихий успех» запрещён.
- **D-M2-5 (frozen) — prompt всегда содержит `## Original request`** (полный `runs.prompt`),
  для всех agent-узлов, не только entry.
- **D-M2-6 (frozen) — миграционные колонки приняты как в §4.1:** `pipeline_steps.cycle`,
  `pipeline_steps.state` += `cancelled`, `artifacts.attempt`.
- **D-M2-7 (frozen, known gap) — `runs.project_id`/`workflow_id` без FK.** Снимок
  самодостаточен; правила удаления проекта/workflow (CASCADE vs SET NULL vs запрет)
  решаются позже отдельной миграцией. До этого удаление проекта не блокируется ссылкой
  run, история run сохраняется — это осознанный пробел M2.0.

## 18. Ссылки

- `docs/domain/run-lifecycle.md`, `docs/domain/engine-adapter.md`,
  `docs/domain/execution-seam.md`, `docs/domain/omp-adapter.md`, ADR 0002;
- `docs/db/steps-artifacts.md`, `docs/db/runs-schema.md`, `docs/api/RUNS.md`,
  `docs/api/WORKFLOWS.md`;
- `docs/product/{runs-experience,cli-journey,priorities,definition-of-done}.md`
  (M1-решения и DoD, обязательны для M2-тикетов);
- `docs/design/runs-ui.md` (Run detail IA; Activity/Changes/Artifacts — T6.2c);
- legacy-оракул: `src/core/graph/{scheduler,executor}.mjs`, `src/shared/graph/{loops,ports,verdict}.mjs`
  (read-only) — семантика планировщика/циклов/verdict, не байтовый паритет промптов.

## Приложение A — M2.0 acceptance checklist (для тикетов)

Короткая форма §15.1; используется как чек-лист тикетов T5.5a/T5.5c/T5.5e/T5.6/T3.9/T6.2c.
Полные Given/When — §15.1.

| # | чек | тикет |
|---|---|---|
| A1 | create с `workflowId` → `waiting`, snapshot+hash записаны, 4 steps `pending`/`<nodeId>@0` | T5.5a |
| A2 | две OMP-сессии (planner, implementer), cwd = worktree run, `mock:true` даёт тот же граф через mock-adapter | T5.5c, T5.6 |
| A3 | `GET /api/runs/:id/steps` — 4 × `done`, порядок `created_at,id` | T5.5a |
| A4 | `GET /api/runs/:id/events` — `step`-события, gap-free `sequence`, `after/limit` | T3.9 |
| A5 | `GET /api/runs/:id/artifacts` + content: `byte_size`/`sha256` совпадают, `session.json`/`stdout.log`/`diff.patch` есть | T5.5e |
| A6 | run detail: Activity/Changes/Artifacts, polling 3 s, a11y (`aria-live`, keyboard) | T6.2c |
| A7 | cancel в planner-шаге → `cancelled`/`skipped`, OMP-процесс завершён, артефакты сохранены | T5.5c |
| A8 | граф с `script`-узлом → 422 `UNSUPPORTED_FEATURE` + `nodeId`, run не создан | T5.5a |
| A9 | два параллельных run одного проекта — разные worktree, изоляция файлов | T5.6 |
| A10 | ни один run не пишет в `projects.workspace_path`; главный checkout чист | T5.6 |

M2.1-чек-лист (циклы, gates, resume, approval) — §15.2 и тикеты T5.5d/T3.10.
