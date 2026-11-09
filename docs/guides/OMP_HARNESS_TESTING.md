# Запуск Worca с настоящим OMP: пошаговая инструкция

Эта инструкция — для ручной проверки реального workflow через OMP
(oh-my-pi). Всё делается в **твоём обычном терминале** (не в песочнице
агента), потому что OMP пишет авторизацию и сессии в `~/.omp`.

Если что-то пойдёт не так — в конце есть раздел «Если не работает».

---

## 0. Что понадобится

| Что | Как проверить |
|---|---|
| Node.js (см. `.nvmrc`) | `node -v` |
| pnpm 10 | `pnpm -v` |
| `jq` (для скрипта запуска) | `jq --version` |
| OMP >= 18, залогинен | `omp --version` |
| Папка с проектом, который будешь тестировать | — |

Установить зависимости репозитория (один раз):

```sh
cd ~/coding/worca-cc/worca-next
pnpm install
```

---

## 1. Проверь OMP и выбери модель

```sh
omp --version          # должно быть 18 или новее
omp models             # список моделей из твоих подписок GPT/DeepSeek
```

Если моделей нет — залогинься в OMP (`omp login`) и повтори.

Запомни id модели, например `openai/gpt-5.2` или `deepseek/...` — он
понадобится в переменной `WORCA_OMP_MODEL` (можно не указывать, тогда OMP
возьмёт модель по умолчанию из своего профиля).

---

## 2. Выбери папку проекта для теста

Создай **отдельную папку**, которую не жалко отдать агенту. Хороший вариант:

```sh
mkdir -p ~/worca-manual-test
cd ~/worca-manual-test
git init -q
printf '# test project\n' > README.md
git add . && git -c user.email=t@example.com -c user.name=t commit -qm init
```

Почему так:

- **Git-репозиторий** → Worca создаёт отдельный `git worktree` под каждый run
  в `WORCA_WORKTREES_DIR`. Оригинальная папка не меняется.
- **Обычная папка без git** → Worca копирует её (кроме `.git`, `node_modules`,
  `.tools`, store-каталогов). Для больших папок это долго, лучше git.
- **Не выбирай** `worca-next`, домашний каталог или папку с важными
  незакоммиченными файлами: агент получает право писать в копию/worktree, а
  diff потом показывается в UI.

Запомни абсолютный путь к папке — он пойдёт в скрипт запуска.

---

## 3. Подготовь агентов

Workflow-узлы ссылаются на агентов по ключу. В репозитории уже есть готовый
пример: `examples/manual-omp/agents/` (`writer` — пишет один файл).

Скопируй его в рабочую папку (или укажи путь к `examples` напрямую):

```sh
cd ~/coding/worca-cc/worca-next
mkdir -p .tools/manual/agents
cp examples/manual-omp/agents/* .tools/manual/agents/
```

Что внутри:

- `writer.meta.json` — паспорт агента: ключ `writer`, вход `in` (md),
  выход `out` (md, файл `out.md`), тип `producer`.
- `writer.md` — системный промпт агента. Там прямо сказано: записать результат
  в указанный абсолютный путь и **закончить блоком**
  `{"outcome":"done","summary":"..."}`.

**Важно:** без блока `outcome` узел падает с `MISSING_OUTCOME`, без файла
выхода — с `MISSING_OUTPUT`. Это не баг, а контракт движка.

---

## 4. Настрой переменные окружения

Открой терминал, в котором будешь запускать сервер, и выполни (подставь свои
значения):

```sh
cd ~/coding/worca-cc/worca-next

# --- обязательное ---
export WORCA_AGENTS_DIR="$PWD/.tools/manual/agents"      # откуда брать агентов
export WORCA_WORKTREES_DIR="$PWD/.tools/manual/worktrees" # куда класть worktree
export WORCA_STORE_DIR="$PWD/.tools/manual/store"         # артефакты (логи/файлы/diff)
export WORCA_OMP_CWD="$PWD/.tools/manual/project"         # fallback cwd, если у run нет workdir

# --- реальный OMP ---
export WORCA_OMP_MODEL="openai/gpt-5.2"   # id из `omp models`; можно убрать
export WORCA_OMP_SESSION_DIR="$HOME/.worca/sessions"
export WORCA_OMP_GUARDRAILS="normal"      # permissive | normal | strict

# --- лимиты (по желанию) ---
export WORCA_OMP_MAX_TIME="15m"
export WORCA_OMP_MAX_COST="2"
export WORCA_EXECUTOR_MAX_PARALLEL="1"

# --- порт API ---
export PORT=4317
```

Что означает каждая переменная:

| Переменная | Обязательна | Значение |
|---|---|---|
| `WORCA_AGENTS_DIR` | **да** для workflow | папка с `<key>.meta.json` + `<key>.md` |
| `WORCA_WORKTREES_DIR` | да | куда создавать worktree/копии проекта |
| `WORCA_STORE_DIR` | да | где хранить артефакты; OMP получает `--add-dir` на эту папку |
| `WORCA_OMP_CWD` | нет | cwd, если run без workdir; обычно папка проекта |
| `WORCA_OMP_MODEL` | нет | id модели из `omp models` |
| `WORCA_OMP_SESSION_DIR` | нет | где OMP хранит сессии (по умолчанию `<cwd>/.worca/sessions`) |
| `WORCA_OMP_GUARDRAILS` | нет | `permissive` (всё можно), `normal` (по умолчанию), `strict` (только чтение) |
| `WORCA_OMP_MAX_TIME` | нет | максимум времени на один узел, напр. `15m` |
| `WORCA_OMP_MAX_COST` | нет | максимум $ на узел; OMP завершится с typed-ошибкой |
| `PORT` | нет | порт API, по умолчанию 4317 |

**Важно про `strict`:** в strict-режиме агенту запрещены `write`/`edit`,
поэтому workflow-узел не сможет записать выход и упадёт `MISSING_OUTPUT`.
Для тестов workflow используй `normal` (или `permissive`).

---

## 5. Запусти сервер

В том же терминале (переменные уже выставлены):

```sh
node --experimental-strip-types apps/server/src/main.ts
```

Должно появиться что-то вроде:

```
http.request { method: 'GET', path: '/api/health', status: 200 }
```

Проверь в **другом** терминале:

```sh
curl -s localhost:4317/api/health
# {"ok":true,"service":"worca-next"}
```

Что важно знать:

- База по умолчанию — PGlite **в памяти**: после перезапуска сервера проекты,
  workflow и runs исчезают (артефакты в `WORCA_STORE_DIR` остаются).
- Если порт занят: `PORT=4318 node ...` и тогда везде ниже используй 4318.
- Сервер сам создаёт worktree и store-каталоги при первом run.

---

## 6. Создай проект + workflow + запусти run

Во **втором** терминале (сервер уже работает) выполни:

```sh
cd ~/coding/worca-cc/worca-next

# папка проекта, которую выбрал в шаге 2 (абсолютный путь)
./examples/manual-omp/setup.sh ~/worca-manual-test
```

Скрипт:

1. Создаёт проект для выбранной папки.
2. Создаёт workflow `task → writer → end` из
   `examples/manual-omp/workflow-agent.json`.
3. Запускает **реальный** run (без mock).
4. Печатает `runId` и готовые команды для наблюдения.

Для быстрой проверки без OMP (проверить, что сервер/очередь/UI живы):

```sh
./examples/manual-omp/setup.sh ~/worca-manual-test --mock \
  --workflow examples/manual-omp/workflow-task-end.json
```

Mock-режим не пишет файлы, поэтому подходит только для графа `task → end`.
Для agent-узлов нужен реальный OMP.

Хочешь другой граф — передай свой файл: `--workflow /путь/к/graph.json`.
Граф должен быть валиден по контракту (version 2, узлы `task`/`agent`/`end`,
агент по ключу из `WORCA_AGENTS_DIR`).

---

## 7. Смотри, что происходит

Подставь `RUN_ID` из вывода скрипта:

```sh
export RUN_ID=<runId>

curl -s localhost:4317/api/runs/$RUN_ID | jq '{status,workflowId,graphSnapshotHash,engine}'
curl -s localhost:4317/api/runs/$RUN_ID/steps | jq '.[] | {nodeExecutionId,state,attempt,cycle}'
curl -s localhost:4317/api/runs/$RUN_ID/events?limit=100 | jq '.[] | {sequence,type,nodeExecutionId,payload}'
curl -s localhost:4317/api/runs/$RUN_ID/artifacts | jq '.[] | {kind,nodeExecutionId,byteSize,sha256}'
```

Что означают статусы:

| Статус | Что значит |
|---|---|
| `waiting` | run создан, ждёт исполнителя |
| `starting` → `working` | исполнитель взял run, пошли узлы |
| `paused` | поставлен на паузу (Pause) |
| `needs-you` | ждёт человека (появится с approval-гейтами, T5.5d) |
| `done` | дошли до узла `end` |
| `failed` | узел упал или граф «тихо» закончился без `end` (warning `QUIESCED_WITHOUT_END`) |
| `cancelled` | отменён |
| `interrupted` | сервер упал/перезапустился во время run (recovery) |

Артефакты, которые должны появиться у успешного agent-run:

| kind | Что это |
|---|---|
| `task` | текст задачи, с которым стартовал run |
| `output` | файл, который агент записал в выходной порт (`out.md`) |
| `log` | stdout-лог узла |
| `session` | ссылка на OMP-сессию (`session.json`, id/путь, без копии файла) |
| `diff` | git diff изменений worktree относительно базы (если проект — git) |

Скачать содержимое артефакта:

```sh
ART=$(curl -s localhost:4317/api/runs/$RUN_ID/artifacts | jq -r '.[] | select(.kind=="output") | .id' | head -1)
curl -s localhost:4317/api/runs/$RUN_ID/artifacts/$ART/content
```

Пауза/резюм/отмена:

```sh
curl -s -X POST localhost:4317/api/runs/$RUN_ID/pause   # 200 + RunDto (paused)
curl -s -X POST localhost:4317/api/runs/$RUN_ID/resume  # 200 + RunDto
curl -s -X POST localhost:4317/api/runs/$RUN_ID/cancel  # 200 + RunDto (cancelled)
```

Повторный pause на уже приостановленном run → `409` (так задумано).

---

## 8. Посмотри в UI

В отдельном терминале:

```sh
cd ~/coding/worca-cc/worca-next
VITE_API_BASE_URL=/api pnpm dev:web
```

Браузер обращается к `/api` на том же порту `5175`, а Vite проксирует запросы
на API `http://127.0.0.1:4317`. Это не требует CORS на сервере.
Если API запущен на другом порту, передай его адрес веб-серверу:

```sh
WORCA_API_URL=http://127.0.0.1:4318/api VITE_API_BASE_URL=/api pnpm dev:web
```

Vite использует только origin из `WORCA_API_URL`: суффикс `/api` можно оставить,
а любой другой путь (и credentials/query/fragment) — ошибка старта с именем
переменной. Пустое значение равно дефолту `http://127.0.0.1:4317/api`.

Открой `http://127.0.0.1:5175/runs` → нужный run. На странице run:

- **Overview** — статус, факты, кнопки Pause/Resume/Cancel.
- **Activity** — шаги workflow (nodeId, состояние, attempt).
- **Timeline** — события (`step`, `artifact`, `warning`).
- **Artifacts** — список артефактов; текст/json/diff открываются прямо в
  браузере, бинарные и большие (>2 МиБ) — скачиваются.
- **Changes** — diff по worktree (если проект был git-репозиторием).

UI обновляется опросом каждые 3 секунды, пока вкладка активна.

---

## 9. Если не работает

| Симптом | Причина и что делать |
|---|---|
| Сервер не стартует, `ERR_MODULE_NOT_FOUND` | `pnpm install` в корне репозитория |
| `EADDRINUSE` | занят порт: `PORT=4318` и те же переменные; скрипту передай `WORCA_API_URL=http://127.0.0.1:4318/api` |
| `POST /runs` → `422 real engines are not available` | это старый сервер; обнови `git pull` и перезапусти |
| `422` с текстом про OMP/doctor | OMP не найден или старее 18: `omp --version`, `omp login` |
| Workflow не создаётся, `422 V4`/«unknown agent» | `WORCA_AGENTS_DIR` не указывает на папку с `writer.meta.json`, либо ключ в графе не совпадает с именем файла |
| Run `failed`, событие `MISSING_OUTCOME` | агент не закончил ответ блоком `{"outcome":"done","summary":"..."}` — поправь `writer.md`/промпт |
| Run `failed`, событие `MISSING_OUTPUT` | агент не записал выходной файл: проверь guardrails (`normal`/`permissive`, не `strict`) и что промпт содержит абсолютный путь |
| Run висит в `starting`, шаги `done` | старый сервер без фикса #63; обнови `main` и перезапусти |
| Run `failed`, `QUIESCED_WITHOUT_END` | в графе нет достижимого `end` или отстрелились не те `outcome`-ветки |
| Pause/Resume → `409` | статус уже изменился; обнови run (`GET /runs/:id`) — это штатное поведение |
| Повторный setup даёт `409` на проект | PGlite в памяти уже содержит проект с этим путём: перезапусти сервер |
| UI пустой / ошибки сети | используй `VITE_API_BASE_URL=/api`; проверь API и `WORCA_API_URL` для Vite (по умолчанию `http://127.0.0.1:4317/api`). Прямой адрес API в `VITE_API_BASE_URL` (не через прокси) требует CORS |
| Артефакт `404` | артефакт принадлежит другому run или ещё не создан |
| OMP пишет «нет доступа к пути» | проверь, что `WORCA_STORE_DIR` выставлен (сервер добавит `--add-dir`) и обнови `main` (фикс #64) |

Если сервер упал/перезапустился во время run: recovery переведёт run в
`interrupted`. Артефакты и шаги останутся; полный `--restore` OMP-сессии —
следующий этап (T5.5d).

---

## 10. Что в этой сборке ещё не работает (M2.0)

- Циклы, human-approval-гейты и endpoint `answer` (T5.5d/T3.10b).
- WebSocket/live-события (сейчас polling), workflow editor, чат, расписания.
- CLI-команды `runs events`/`runs artifacts` (API есть, CLI — позже).
- Mock-движок не пишет файлы: agent-узлы в mock падают `MISSING_OUTPUT`.

---

## 11. Короткий чеклист

- [ ] `omp --version` >= 18 и `omp models` показывает модель
- [ ] `pnpm install` в репозитории
- [ ] выбрана отдельная папка проекта (лучше git-репозиторий)
- [ ] `WORCA_AGENTS_DIR`, `WORCA_WORKTREES_DIR`, `WORCA_STORE_DIR` выставлены
- [ ] сервер запущен, `curl localhost:4317/api/health` → 200
- [ ] `./examples/manual-omp/setup.sh <папка>` создал run
- [ ] `GET /runs/<id>` дошёл до `done`
- [ ] в `/steps` два шага `done`, в `/artifacts` есть `task`, `output`, `log`, `session` (и `diff`, если git)
- [ ] UI `http://127.0.0.1:5175/runs/<id>` показывает Activity/Timeline/Artifacts
