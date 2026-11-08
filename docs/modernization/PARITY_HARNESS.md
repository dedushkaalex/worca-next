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
- `graph-differential-script-fixtures.mjs` — V4 script sidecar-строки.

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
