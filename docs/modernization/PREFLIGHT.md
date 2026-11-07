# PREFLIGHT — worca

Проверки окружения и границ до любых изменений кода. Дата: 2026-11-07.

## Answers (пять вопросов человека)

1. **Scope** — переписываем **весь продукт** (backend + CLI + web UI).
   Внешние потребители: пользователи npm-пакета `@worca/app`, авторы плагинов
   (API v5), установленные инсталляции с БД/данными.
   _Ответ получен от человека 2026-11-07._
2. **Build & test locally** — **открытый вопрос.** `node_modules` отсутствует;
   полный прогон требует `npm ci` и доступа к npm registry (в песочнице кэш
   `~/.npm` недоступен → `EROFS`). Время полного suite неизвестно (CI делит на
   fast/slow; самый долгий suite в истории — 23 мин). Нужен замер.
3. **Bespoke build infrastructure** — нет: один npm-пакет, без сборки (plain
   ESM), CI на GitHub Actions.
4. **Prior attempts** — **открытый вопрос.** История: Python-линия (`master`,
   0.x) и Node-линия (`dev`, 1.x). Записей о переписывании не найдено.
5. **Off limits** — **открытый вопрос.** Внешний upstream нам не принадлежит;
   работаем с локальным baseline-тегом.

## Check 1 — Stack

Node.js ESM (`.mjs`), без сборки. UI — vanilla ES modules, без фреймворка.
Хранилище — встроенный `node:sqlite`, schema v88. Сервер — Express 5 + `ws`.
Зависимости зафиксированы `npm-shrinkwrap.json`. Тесты — `node:test`, свой
раннер (`tools/test.mjs`), tiers fast/slow. 28 CLI-субкоманд, 465 HTTP-маршрутов,
67 таблиц.

## Check 2 — Analysis tooling

| Инструмент                                | Статус            | Что деградирует                                                                                                                                  |
| ----------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `python3`                                 | ✅ 3.14.8         | proof-скрипты upstream рассчитаны на 3.8–3.13; проверить совместимость перед вендорингом                                                         |
| `scc` / `cloc`                            | ❌ отсутствуют    | LOC/сложность — только `find`+`wc`; COCOMO грубее                                                                                                |
| `lizard`                                  | ❌ отсутствует    | portfolio-сложность недоступна                                                                                                                   |
| `rg`, `jq`, `git`, `docker`               | ✅                | —                                                                                                                                                |
| `node` 24.22.2, `pnpm` 10.33, `npm` 11.20 | ✅                | —                                                                                                                                                |
| npm registry из bash                      | ⚠️                | кэш `~/.npm` вне workspace → `EROFS`; версии сверялись через registry API. `pnpm i` потребует полного доступа или `npm_config_cache` в workspace |
| `oxlint`, `oxfmt`, `tsc`/`tsgo`, Effect 4 | ❌ не установлены | появятся в P1; цель пока не доказана                                                                                                             |

Установка: `pacman -S scc cloc` (Arch), `pipx install lizard`.

## Check 3 — Build toolchain (доказательство на ЭТОМ коде)

- **3a. Build definition прочитан.** `package.json` (Node ≥22.19, npm),
  `.github/workflows/ci.yml` (tiers, sharding, pinned actions),
  `npm-shrinkwrap.json` (точные версии). Локальной сборки нет.
- **3b. Smoke — не выполнен:** `node_modules` отсутствует, `worca help` падает
  на `ERR_MODULE_NOT_FOUND: diff`. Требуется `npm ci` (сеть + время) и
  `npm run smoke` (mock-режим, без токенов).
- **Target stack (Effect 4.1.2 + Postgres + React 19/Vite 8/TS 7)** — будет
  доказан в P1: `pnpm install`, `tsc/tsgo --noEmit`, `vitest run`,
  `vite build`, `docker compose up db` + smoke `effect/sql-pg`.
  Сейчас не доказан → `transform` помечен Ready-with-gaps.

## Check 4 — Source completeness

- 680 модулей `src/`, 482 файла `ui/public/`, 2078 тестовых файлов, 47 docs.
- ESM-импорты разрешаются только после установки зависимостей (см. Check 3b).
- Схемы БД генерируются кодом (`src/core/db.mjs`, 88 миграций); отдельного
  DDL-файла нет — контракт извлекается из кода и живой БД.
- Бинарных артефактов без исходников нет.

## Check 5 — Optional context

- Git-история: 4406 коммитов, 786 с номерами PR, ~14 контрибьюторов.
- APM/телеметрия не подключена.

## Check 6 — Scope boundary

Репозиторий — **вся система** (один публикуемый пакет `@worca/app`).
Исходящих зависимостей за пределы репозитория нет. Входящая blast radius:
(а) пользователи npm-пакета, (б) сторонние плагины Worca (API v5), (в)
существующие инсталляции с данными schema v88. Каждый пункт требует решения в
brief.

## Check 7 — Protection of legacy

- DSH-песочница: `workspace-write` (запись только в корень репозитория).
- `.claude/settings.json` с deny-правилами нет; per-path deny в DSH не
  поддерживается → защита дисциплиной: перед каждым коммитом `git status`,
  запрещено писать в `src/`, `ui/`, `agents/`, `plugins/`, `scripts/`.
- Baseline фиксируется тегом до первого изменения.

## Итог

| Команда                      | Готовность                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| assess / map / extract-rules | ✅ Ready (python есть; scc нет — деградация метрик приемлема)                                   |
| brief                        | ✅ Ready (артефакты discovery + это)                                                            |
| transform (пилот)            | ⚠️ Ready-with-gaps — новый стек не доказан (P1), Postgres-режим не выбран, `npm ci` не выполнен |
| verify                       | ⚠️ Ready-with-gaps — нужен работающий способ запускать старую систему                           |
| harden                       | ⚠️ Ready-with-gaps — SAST под JS/TS (oxlint security-правила / semgrep) не выбран               |

**Главное, что нужно исправить первым:** выполнить `npm ci` и зафиксировать
время/результат полного `npm test` (оракул для verify) — с полным доступом или
`npm_config_cache` в workspace. **Следующий шаг:** утвердить
`MODERNIZATION_BRIEF.md` v2 (Postgres-режим, данные, plugin API).
