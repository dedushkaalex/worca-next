#!/usr/bin/env bash
# Создаёт проект, workflow и запускает run против уже запущенного сервера.
#
#   ./examples/manual-omp/setup.sh /путь/к/папке/проекта
#   ./examples/manual-omp/setup.sh /путь/к/проекту --mock \
#       --workflow examples/manual-omp/workflow-task-end.json
#
# Сервер должен быть запущен с WORCA_AGENTS_DIR=<repo>/examples/manual-omp/agents
# (см. docs/guides/OMP_HARNESS_TESTING.md). Скрипт только вызывает API.
set -euo pipefail

BASE="${WORCA_API_URL:-http://127.0.0.1:4317/api}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"

PROJECT_DIR=""
MOCK=0
WORKFLOW="${SCRIPT_DIR}/workflow-agent.json"
PROMPT="Напиши один короткий абзац о том, почему важны понятные сообщения об ошибках."

while [ $# -gt 0 ]; do
  case "$1" in
    --mock) MOCK=1; shift ;;
    --workflow) WORKFLOW="$2"; shift 2 ;;
    --workflow=*) WORKFLOW="${1#*=}"; shift ;;
    --prompt) PROMPT="$2"; shift 2 ;;
    --prompt=*) PROMPT="${1#*=}"; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    -*) echo "Неизвестный флаг: $1" >&2; exit 2 ;;
    *) PROJECT_DIR="$1"; shift ;;
  esac
done

if [ -z "${PROJECT_DIR}" ]; then
  echo "Укажи папку проекта: $0 /путь/к/папке" >&2
  exit 2
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "Нужен jq (brew install jq / apt install jq)" >&2
  exit 2
fi

if [ ! -d "${PROJECT_DIR}" ]; then
  echo "Папка не найдена: ${PROJECT_DIR}" >&2
  exit 2
fi

PROJECT_PATH="$(cd -- "${PROJECT_DIR}" && pwd -P)"
PROJECT_NAME="$(basename -- "${PROJECT_PATH}")"
if [ -z "${PROJECT_NAME}" ] || [ "${PROJECT_NAME}" = "/" ]; then
  PROJECT_NAME="manual-project"
fi

api() {
  local method="$1" path="$2" body="${3-}"
  if [ -n "${body}" ]; then
    curl -sS -X "${method}" "${BASE}${path}" -H 'content-type: application/json' --data-binary "${body}"
  else
    curl -sS -X "${method}" "${BASE}${path}"
  fi
}

fail_with() {
  echo "" >&2
  echo "ОШИБКА: $1" >&2
  echo "Ответ сервера: $2" >&2
  echo "" >&2
  echo "Подсказки:" >&2
  echo "  - сервер запущен и отвечает? curl -s ${BASE}/health" >&2
  echo "  - сервер запущен с WORCA_AGENTS_DIR=$(printf '%q' "${REPO_ROOT}/examples/manual-omp/agents")?" >&2
  echo "  - проект с таким путём уже создан? PGlite живёт в памяти: перезапусти сервер." >&2
  exit 1
}

echo "== 1/3. Создаю проект для папки: ${PROJECT_PATH}"
PROJECT_BODY="$(jq -nc --arg name "${PROJECT_NAME}" --arg path "${PROJECT_PATH}" '{name:$name,workspacePath:$path}')"
PROJECT_RESPONSE="$(api POST "/projects" "${PROJECT_BODY}")"
PROJECT_ID="$(printf '%s' "${PROJECT_RESPONSE}" | jq -r '.id // empty')"
if [ -z "${PROJECT_ID}" ]; then
  fail_with "не удалось создать проект" "${PROJECT_RESPONSE}"
fi
echo "   projectId=${PROJECT_ID}"

echo "== 2/3. Создаю workflow из ${WORKFLOW}"
if [ ! -f "${WORKFLOW}" ]; then
  echo "Файл workflow не найден: ${WORKFLOW}" >&2
  exit 2
fi
WORKFLOW_BODY="$(jq -nc --arg name "manual-$(date +%H%M%S)" --slurpfile graph "${WORKFLOW}" '{name:$name,graph:$graph[0]}')"
WORKFLOW_RESPONSE="$(api POST "/projects/${PROJECT_ID}/workflows" "${WORKFLOW_BODY}")"
WORKFLOW_ID="$(printf '%s' "${WORKFLOW_RESPONSE}" | jq -r '.id // empty')"
if [ -z "${WORKFLOW_ID}" ]; then
  fail_with "workflow отклонён (граф или агент невалиден)" "${WORKFLOW_RESPONSE}"
fi
echo "   workflowId=${WORKFLOW_ID}"

echo "== 3/3. Запускаю run (mock=${MOCK})"
if [ "${MOCK}" = "1" ]; then MOCK_JSON=true; else MOCK_JSON=false; fi
RUN_BODY="$(jq -nc --arg prompt "${PROMPT}" --arg workflow "${WORKFLOW_ID}" --arg project "${PROJECT_ID}" --argjson mock "${MOCK_JSON}" \
  '{prompt:$prompt,workflowId:$workflow,projectId:$project,mock:$mock}')"
RUN_RESPONSE="$(api POST "/runs" "${RUN_BODY}")"
RUN_ID="$(printf '%s' "${RUN_RESPONSE}" | jq -r '.id // empty')"
if [ -z "${RUN_ID}" ]; then
  fail_with "run отклонён (для реального OMP: проверь omp --version и авторизацию; для workflow — WORCA_AGENTS_DIR)" "${RUN_RESPONSE}"
fi
echo "   runId=${RUN_ID}"

echo ""
echo "Готово. Смотри прогресс:"
echo ""
echo "  curl -s ${BASE}/runs/${RUN_ID} | jq '{status,workflowId,graphSnapshotHash}'"
echo "  curl -s ${BASE}/runs/${RUN_ID}/steps | jq '.[] | {nodeExecutionId,state,attempt}'"
echo "  curl -s ${BASE}/runs/${RUN_ID}/events?limit=50 | jq '.[] | {sequence,type,payload}'"
echo "  curl -s ${BASE}/runs/${RUN_ID}/artifacts | jq '.[] | {kind,nodeExecutionId,byteSize}'"
echo ""
echo "UI:  WORCA_API_URL=${BASE} VITE_API_BASE_URL=/api pnpm dev:web  ->  http://127.0.0.1:5175/runs/${RUN_ID}"
echo ""
echo "Однострочный статус:"
echo "  watch -n 2 \"curl -s ${BASE}/runs/${RUN_ID} | jq -r .status\""
