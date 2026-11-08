# PARITY HARNESS — спецификация

Цель: доказывать, что новый продукт ведёт себя как baseline, а не «выглядит
похоже». Вердикт считает скрипт по файлам (см.
`.dsh/skills/code-modernization/references/proof.md`).

## 1. Принципы

1. **Оракул — старый код**, запущенный из baseline-тега. Один раз записываем,
   потом переигрываем.
2. **Корпус фикстур версионируется** (`modernization/worca/equivalence/`),
   запись — только из старого бинаря/сервера.
3. **Нормализация явная**: id, время, пути, порты, порядок — правила в
   `normalize.ts`, каждое маскирование с причиной.
4. **Непроверенное ≠ равное**: отсутствие наблюдения даёт `unknown`, не `pass`.
5. **Никаких ручных правок** результатов и ожиданий.

## 2. Компоненты (`packages/parity`)

```
capture/    запись корпуса из старого бинаря/сервера (CLI, HTTP, WS, DB, файлы)
compare/    компараторы + нормализация + отчёт (JSON + Markdown)
corpus/     зафиксированные фикстуры и ожидания (в modernization/.../equivalence)
runner/     орекстратор: поднять старый/новый, прогнать, собрать отчёт
```

## 3. Компараторы

### 3.1 CLI

- Запуск: старый `node src/cli/worca-cc.mjs …` и новый `worca …` на одинаковых
  фикстурных проектах в изолированных `WORCA_HOME`.
- Сравниваем: exit code, stdout (в `--json` — семантически, после нормализации
  id/путей/времени), stderr (класс ошибки, не текст), side effects (git refs,
  файлы, строки БД).
- Кейсы: 28 субкоманд × happy path + usage-error + pause/stop.

### 3.2 HTTP

- Оба сервера поднимаются на свободных портах, `WORCA_HOME` — разные.
- Корпус: записанные (method, path, headers, body) из старого сервера на
  подготовленных данных; replay в новый.
- Сравниваем: status, content-type, JSON-тело после нормализации, набор
  ключей; ошибки — code, не message.

### 3.3 WebSocket

- Записываем последовательность фреймов старого сервера на сценарий
  (run created → progress → ask → done).
- Replay в новый; сравниваем типы событий и ключи payload; порядок
  независимых событий — как мультимножество.

### 3.4 База

- Импорт фикстурной SQLite v88 → Postgres.
- Сверка: счётчики строк по таблицам, контрольные выборки (по 100 строк на
  таблицу, нормализованные), инварианты (уникальные ключи, FK-эквиваленты,
  `store_meta`, версия схемы).
- Для новых записей: одинаковый сценарий → одинаковые строки (кроме id/времён).

### 3.5 Форматы

- Round-trip: читаем старые `agents/*`, `*.meta.json`, workflow v2, plugin
  manifest, scripts meta; пишем новыми; сравниваем нормализованно.
- Обратная совместимость: старые файлы читаются новым кодом без потерь.

### 3.6 UI

- Playwright: оба UI на одинаковых данных; для каждого маршрута — DOM-снимок
  (структура и тексты), a11y-дерево, скриншот.
- Скриншот-дифф: порог на пиксели + маска динамических зон (время, аватары).
- Интерактивные сценарии: создать прогон → ответить на вопрос → открыть diff.

## 4. Отчёт

`equivalence/<module>/REPORT.json`:

```json
{
  "module": "...",
  "generatedAt": "...",
  "checks": [
    {
      "id": "cli-runs-json",
      "status": "pass|fail|unknown",
      "expected": "corpus/...",
      "actual": "out/...",
      "diff": "..."
    }
  ],
  "counts": { "pass": 0, "fail": 0, "unknown": 0 }
}
```

Вердикт модуля: `PROVEN` только если `fail=0` и `unknown=0` по обязательным
проверкам; иначе `PARTLY PROVEN` / `NOT PROVEN` (как в proof.md).

## 5. CI

- PR: CLI + форматы + БД-инварианты на изменённых пакетах (быстро).
- Nightly: полный HTTP/WS-корпус + Playwright + мутации (Stryker, incremental).
- Перед cutover: полный прогон, 2 недели shadow.

## 6. Порядок внедрения

1. P0: зафиксировать корпус CLI-usage/exit codes и форматы (не требует сервера).
2. P1: каркас `packages/parity` + нормализация + отчёт.
3. P2 (пилот): CLI `run --mock`, граф-валидация, запись прогона в БД.
4. P3+: HTTP/WS/БД по мере готовности модулей; UI — с P6.

## 7. Дифференциальный корпус графа

`packages/parity/scripts/graph-differential.mjs` — раннер: только сравнение и отчёт.
Корпус разбит по тикетам из-за лимита 300 строк на скрипт:

- `graph-differential-fixtures.mjs` — базовые строки (V1–V24, V31) и `BASE_PORTS`;
  builder'ы экспортируются отсюда, `IMPLEMENTED` покрывает V1–V31;
- `graph-differential-session-fixtures.mjs` — сессии V25–V30;
- `graph-differential-role-review-fixtures.mjs` — провайдерские V31-`secondOpinion`;
- `graph-differential-type-fixtures.mjs` — V3 пустой `key` и V8 `or.out(any)`-строки;
- `graph-differential-script-fixtures.mjs` — V4 script sidecar-строки;
- `graph-differential-v22-fixtures.mjs` — V22 script config-строки (вынесены из base);
- `graph-differential-compare.mjs` — компаратор строк и его self-test (T1.13).

`script-meta-differential.mjs` — отдельный корпус sidecar-меты (errors/warnings/meta);
сами кейсы — в `script-meta-differential-fixtures.mjs` (тот же 300-строчный лимит).

Оба дифференциала — **локальные гейты** (`pnpm parity:graph`, `pnpm parity:script-meta`),
как graph differential: CI их не запускает (CI гоняет `pnpm verify`). Оба раннера
завершаются кодом 0 только при полном совпадении и кодом 1 на любом расхождении;
graph пишет отчёт в `docs/modernization/graph-differential.json`, script-meta
печатает итог в stdout.

Раннер конкатенирует все списки, поэтому ни одна строка не фильтруется молча.
Новая строка идёт в корпус своего тикета; новый тикет добавляет свой модуль
`graph-differential-<topic>-fixtures.mjs` и строку конкатенации в раннере.
Запуск: `node packages/parity/scripts/graph-differential.mjs` (baseline-репозиторий
ожидается рядом, `../`), отчёт — `docs/modernization/graph-differential.json`.

### 7.1 Контракт строки фикстуры (T1.13, issue #7)

Строка корпуса — `[name, template, portOverrides?, expected?]`:

- **без `expected`** — исторический режим: сравниваются дедуплицированные наборы
  кодов раздельно по sinks (`errors`/`warnings`): baseline, ограниченный
  `IMPLEMENTED`, против нашего порта (сообщения в этом режиме не проверяются);
В отчёте строка без `expected` помечается `"mode": "codes"`, строка с ним —
`"mode": "messages"`; `summary.messageRows` считает message-строки, и каждая
такая строка несёт рядом с фактическими кодами свой замороженный `expected`-блок;
каждая строка также несёт `failures` — компактные per-issue diff'ы компаратора
(пустой массив при `ok`).

- **с `expected`** — замороженное ожидание
  `{ errors?: ExpectedIssue[], warnings?: ExpectedIssue[] }`, где
  `ExpectedIssue = { code, message, nodeId?, wireId?, portId?, wireIds?,
  incomplete?, sessionId? }`. Сравниваются код, точный `message`, payload-поля
  (`nodeId`/`wireId`/`portId`/`wireIds`/`sessionId`) и `incomplete`; порядок
  issues не важен (каноническая сортировка), `wireIds` сравнивается как
  множество (это identity-список: повторные вхождения схлопываются),
  транспортные поля (наш внутренний `level`) игнорируются. `incomplete` —
  boolean: отсутствие и `false` нормализуются одинаково (payload значит «работа
  ещё не сделана», а не identity), значимо только `true`.
  Отсутствующий `expected` (или `null`) означает legacy-режим code-set; в
  message-режиме отсутствующий sink означает «в этом sink ничего не ожидается».
  Строка проходит, только если **и baseline** (ограниченный `IMPLEMENTED`),
  **и** наш порт совпадают с замороженным блоком — дрейф самого оракула тоже
  репортится как расхождение. Baseline фильтруется по `IMPLEMENTED`, поэтому
  заморозить в `expected` код, который baseline выдаёт, но порт ещё не
  реализует, нельзя: такая строка упадёт как drift — такие коды добавляются в
  `expected` только вместе с их реализацией. Такой блок — это локальный гейт:
  сообщения проверяются только на строках, где он задан (перевод строк —
  постепенный).

Компаратор живёт в `graph-differential-compare.mjs`, его contract-self-test — в
соседнем `graph-differential-compare.selftest.mjs` (кейсы: оба sink, порядок,
точный message, `nodeId`/`portId`/отсутствующий `wireId`, `incomplete`,
`wireIds`-множество, мультимножество дубликатов, лишний/пропавший issue, неверный
sink, дрейф baseline, message-mode `IMPLEMENTED`-фильтр, wording failure-строк,
игнор транспортных полей и legacy-режим). Failure-строки печатают компактный
per-issue diff (`missing`/`extra`, до 3 issues на строку), а не полный JSON
ожиданий. Запуск:

```sh
pnpm parity:graph --self-test
```

Self-test не требует legacy-чекаута, но сам graph differential требует, поэтому
он остаётся **локальным гейтом**: `pnpm verify`/CI его не запускают (его можно
подключить к `verify` отдельной задачей).

Как proof контракта переведены: все 8 V22-строк, V15/V19 warning-строки,
V3/V8-строки T1.11 (включая honest-mismatch с payload) и 3 V4 script-строки
(python-строка остаётся в code-set: её baseline-сообщение содержит host-probe) —
итого 17 строк message-режима. Остальные строки остаются в code-set режиме.
`script-meta`/`agent-meta` дифференциалы сохраняют свой ordered-list компаратор:
их issues — упорядоченные строки сообщений, а не объекты кодов (общий компаратор
не применим без смены их контракта).
