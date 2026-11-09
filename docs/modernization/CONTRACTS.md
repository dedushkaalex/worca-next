# CONTRACTS — baseline worca 1.19.0-rc.1

Источник истины: код на `0e006ee4d`. Извлечено статически (без запуска).
Машинные артефакты: `api-inventory.json`, `TOPOLOGY.json`.

## 1. CLI

28 субкоманд (`SUBCOMMANDS` в `src/cli/worca-cc.mjs`):

```
add list remove resume run runs logs stop pause doctor
plugin marketplace config flags ui workflow metrics script policy
schedule models container broker extension proxy memory setup sessions
```

Групповые субкоманды с вложенными глаголами: `plugin` (install/update/remove/
purge/enable/disable/doctor/link/reimport/init/new-script/validate/exec/channel),
`marketplace` (add/list/refresh/remove), `models` (list/import/set/test),
`workflow` (list/export/import), `script` (list/show/new/rm/test),
`schedule` (list/show/run-now/move/cancel/skip/pause/resume/log),
`metrics` (push/pr-workflow), `policy` (show/pull/init/setup),
`ui` (start/stop/restart/status), `container`, `broker`, `memory`, `setup`,
`sessions`, `proxy` (login/status/test/logout), `flags`, `config`.

Коды выхода (контракт для CI):

| Код | Значение                                                  |
| --- | --------------------------------------------------------- |
| 0   | прогон завершён; интерактивный прогон поставлен на паузу  |
| 1   | жёсткая ошибка, stop, или пауза, вызванная ошибкой        |
| 2   | ошибка использования (usage)                              |
| 3   | пауза под `--yes`: прогон запаркован, резюмировать некому |

Флаги: 200+ вхождений; ключевые — `--project`, `--prompt`, `--file`, `--title`,
`--workflow`, `--engine`, `--model`, `--mock`, `--yes/--non-interactive`,
`--json`, `--branch`, `--on-source-branch`, `--source-branch`, `--guardrails`,
`--allow-unguarded-engine`, `--at/--every/--cron`, `--after/--after-any`,
`--tag`, `--memory-scope/--no-memory`, `--night`, `--ignore-cost-cap`,
`--past-team-cap`, `--reason`, `--wait`, `--port`, `--open`, `--install`,
`--format`, `--out`, `--dry-run`, `--force`, `--all`, `--from`, `--target`,
`--runtime`, `--param`, `--case`, `--run-cases`, `--permission-mode`,
`--profile`, `--with`, `--inspect`, `--global`, `--keep-version`, `--keep-mine`.

Машиночитаемый режим: `--json` у `runs`, `logs`, `workflow export`,
`plugin validate`, `metrics` и др.; формат — стабильный контракт.

## 2. HTTP API

**465 маршрутов**: GET 186, POST 198, PUT 27, PATCH 16, DELETE 38.
Полный список с файлом и строкой — `api-inventory.json`.

Крупнейшие префиксы: `/api/runs` 45, `/api/ask` 36, `/api/workspaces` 36,
`/api/projects` 31, `/api/mcp` 20, `/api/plugins` 15, `/api/history` 13,
`/api/memory` 12, `/api/providers` 12, `/api/scripts` 12, `/api/schedules` 10,
`/api/shape` 10, `/api/automations` 9, `/api/extension` 9, `/api/models` 9.

Аутентификация/доступ: instance token (`X-Worca-UI-Token` из `ui.json`) при
agent isolation; `WORCA_IDENTITY_HEADER` только с `WORCA_IDENTITY_TRUSTED_PROXIES`;
LAN-запросы при `WORCA_HOST=0.0.0.0` в local mode → 403; Cloudflare Access
проверяется на каждом запросе в hosted-режиме.

Live-обновления: WebSocket-канал с событиями run/progress/ask/chat; точный
каталог событий — открытый пункт (нужен запуск старого сервера).

Ошибки: единая форма `{ error, message?, code? }` с HTTP-кодами 400/403/404/
409/422/500. `error` — короткая человеческая фраза, `message` — необязательная
деталь, `code` — стабильный машинный код из `API_ERROR_CODES` (`BAD_REQUEST`,
`FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `UNPROCESSABLE`, `INTERNAL`); непойманный дефект → 500
`{ "error": "internal error", "code": "INTERNAL" }` без внутреннего текста.
Реализация: `packages/contracts/src/errors.ts` + `apps/server/src/api/errors.ts`;
baseline — `ui/server.mjs` и `ui/routes/**`.

### Фундамент API (T3.1)

- **Instance identity** (`packages/contracts/src/instance.ts`): `GET /api/identity`
  → `{ instanceId, service, version }`; `InstanceId` — брендированная строка
  по общему `OPAQUE_ID_PATTERN` (8–128 символов `[A-Za-z0-9._:-]`); стабильна на
  время процесса (`WORCA_INSTANCE_ID` или случайный UUID, `npm_package_version`
  или `0.0.0`).
- **Request id**: заголовок `x-request-id` с той же грамматикой; отсутствует →
  минтится, валидный → эхо, битый → 400 `BAD_REQUEST` со свежим id в ответе.
  Заголовок есть на каждом ответе; значение доступно эффекту как `RequestId`.
- **Логи** (Effect log, без `console`): `http.request` — `{requestId, method,
  path, status, durationMs}`; `http.error` — то же (включая `durationMs`) + `errorCode` из конверта,
  без cause/payload/stack. Ошибки типизированных endpoint'ов логирует
  продюсер (`logApiFailure`), классифицированные — общий error middleware.
- Реализация: `apps/server/src/{identity.ts,api/request-id.ts,api/observability.ts}`;
  контракт — `docs/api/FOUNDATION.md`.

## 3. База данных

**75 таблиц**, `SCHEMA_VERSION = 88`, 15 `ALTER TABLE`, 53 индекса, 4 уникальных.

Домены:

| Домен                   | Таблицы                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Прогоны                 | `pipelines`, `pipeline_steps`, `pipeline_phases`, `pipeline_tasks`, `pipeline_events`, `pipeline_commands`, `pipeline_member_prs`, `reviews`, `artifacts`, `step_questions`, `clarify`, `skips`, `sub_agents`, `run_groups`, `run_group_members`, `run_labels`, `run_tags`, `run_tag_events`, `run_presets`, `pr_watches`, `pr_watch_runs` |
| Ask/Chat                | `ask_threads`, `ask_messages`, `ask_attachments`, `ask_card_comments`, `ask_chat_groups`, `ask_run_links`, `ask_worktrees`, `ask_cost_ledger`, `chat_conversations`, `chat_deliveries`, `chat_inbound_seen`, `chat_controls`                                                                                                               |
| Workflows/конфиг        | `workflows`, `config_workflow_nodes`, `config_workflow_wires`, `config_workflow_feedbacks`, `project_config`, `settings`, `store_meta`, `guardrail_sets`                                                                                                                                                                                   |
| Проекты/воркспейсы      | `projects`, `workspaces`, `workspace_projects`, `source_bindings`                                                                                                                                                                                                                                                                          |
| Расписания              | `schedules`, `scheduled_runs`                                                                                                                                                                                                                                                                                                              |
| Shape/Requirements      | `shape_features`, `shape_feature_slices`, `shape_feature_notes`, `shape_plans`, `req_features`, `req_turns`, `req_briefs`, `req_contexts`, `req_attachments`, `req_export_links`, `req_export_setups`, `req_starts`, `req_helper_messages`, `req_cost_ledger`                                                                              |
| MCP/плагины/скиллы      | `mcp_*` (реестр в коде), `plugins`-состояние в `store_meta`, skills                                                                                                                                                                                                                                                                        |
| Терминал/Actions        | `terminal_sessions`, `terminal_blocks`, `terminal_audit`, `terminal_worktrees`                                                                                                                                                                                                                                                             |
| Метрики/политика/память | `cost_ledger`, `utility_cost_ledger`, `model_cost_flags`, `night_decisions`, `notifications`, `notification_reads`, `diff_comments`, `automation_rules`, `automation_events`, `automation_deliveries`, `automation_cursors`                                                                                                                |

Целевая схема — Postgres/PGlite и проектируется **с нуля** (решение: чистый
старт, brief §5.2); импортёр `v88 → Postgres` не пишем. Правила типов:
`TEXT`→`TEXT`, `INTEGER`→`BIGINT` для id/времён, JSON-колонки→`JSONB`,
времена→`TIMESTAMPTZ`, булевы→`BOOLEAN`, enum-строки→`TEXT + CHECK`;
уникальные индексы и `store_meta` сохраняем как понятия.

## 4. Форматы на диске

### Агенты (35 `.md` + 35 `.meta.json`)

Frontmatter markdown: `name`, `description`, `tools`, `model` (+ предметные
поля). Метаданные (29 ключей): `key`, `metaVersion` (2), `displayName`,
`description`, `domain`, `order`, `agentFile`, `runnerType`, `inputs[]`,
`outputs[]` (`md|json|void`, `filename`, `store`), `ask`, `asksQuestions`,
`questionsLocked`, `questionsDefault`, `fanOut`, `workspaceFanOut`,
`workspaceStrategy`, `workspaceVariantOf`, `progressStage`, `mockRole`,
`promptHints`, `needsRepo`, `placeable`, `requiresAssets`, `scope`,
`sideEffect`, `verdict`, `wantsRequest`, `humanEffort`, `color`, `icon`.

### Скрипты (18 `.meta.json`)

Ключи: `key`, `metaVersion`, `displayName`, `description`, `domain`, `order`,
`file`, `runtime`, `icon`, `color`, `inputs`, `outputs`, `ports`, `params`,
`defaultPorts`, `timeoutMs`, `verdict`, `mock`, `placeable`.

### Workflow v2 (`src/shared/graph/constants.mjs`)

`TEMPLATE_VERSION = 2`; `KINDS = agent|script|task|end|and|or|combine`;
`PORT_TYPES = md|json|void|any`; `MAX_PORTS_PER_SIDE = 8`;
`DEFAULT_MAX_CYCLES = 3`; id-регэкспы `n_…`, `w…`, порт `[a-z][A-Za-z0-9]{0,31}`;
сессии: 2–4 участника, режимы `subagents|shared`.

### Plugin manifest (`worca-cc-plugin.json`, API v5)

Top-level: `name`, `version`, `description`, `author`, `homepage`, `license`,
`engines.worca-cc-api` (согласование версий), `taskSources`, `chatChannels`,
`setup`, `models`, `modelSecrets`, `mcpServers`, `worca`.
Секции: source `id|displayName|module|configSchema|inputs|multiProfile`;
channel `id|displayName|platform|module|ingress(connect|webhook)|capabilities|
configSchema|attachmentHosts`; field `key|type|label|secret|required|default|
help|options|advanced`; input `key|type|label|default|optionsFrom|options`;
model `id|label|efforts|env|cost|upstream|engine`.

### Раскладка данных

`~/.worca-cc/worca-cc.db` (SQLite, WAL), `store/<projectKey>/` (артефакты),
`memory/`, `projects/`, `mcp/secrets.json` (0600), `agent-groups/`, `tmp/ask/`,
`ui.json` (порт/токен), глобальный `settings.json` в home.
Проектный ключ = имя папки + хэш корня (все worktree одного репо — одна история).

## 5. Матрица паритета

| Контракт      | Как проверяем                                                                     | Оракул                          |
| ------------- | --------------------------------------------------------------------------------- | ------------------------------- |
| CLI           | оба бинаря на фикстурах; stdout `--json`, stderr, exit code, side effects         | старый `worca` (после `npm ci`) |
| HTTP          | записанный корпус запросов → оба сервера; status/body/headers (маскируя id/время) | старый сервер                   |
| WS            | запись фреймов старого сервера, replay в новый, сравнение последовательностей     | старый сервер                   |
| БД            | импорт v88 → PG; счётчики строк + контрольные выборки + инварианты                | дамп SQLite                     |
| Форматы       | round-trip: читаем старые файлы, пишем новые, сравниваем нормализованно           | файлы репозитория/фикстуры      |
| UI            | Playwright: DOM/a11y + скриншоты, пороги                                          | старый UI                       |
| Plugin API v5 | сторонний плагин из `plugins/` ставится и работает                                | `plugins/github-source` и др.   |

## 6. Открытые пункты P0

1. Полный DDL: колонки/дефолты доступны только из живой БД — нужен `npm ci` +
   `worca` для `sqlite3 .schema` (или программный дамп).
2. Каталог WS-событий и точные payload — из запущенного старого сервера.
3. Полный каталог env-переменных (`WORCA_*`) — свести из кода.
4. Схема `settings.json` / `project_config` — отдельный проход.
5. Эталонные сценарии для parity-корпуса (runs/ask/workspaces).
