#!/bin/sh
# Real Sych review on DeepSeek Flash.
# Secrets live outside the repository: environment variables, optionally loaded
# from ~/.config/sych/env (chmod 600). Nothing here prints a secret.
set -e

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
# Linked worktrees share the main checkout's `.tools` (binary, config, DB).
MAIN_ROOT=$(CDPATH= cd -- "$(git -C "${ROOT}" rev-parse --git-common-dir)/.." && pwd)

TOOLS=""
for candidate in "${ROOT}/.tools" "${MAIN_ROOT}/.tools"; do
  if [ -f "${candidate}/sych-config/sych.yaml" ]; then
    TOOLS=${candidate}
    break
  fi
done

# Explicit caller values win over the shared env file below.
_saved_db=${SYCH_DATABASE_URL-}
_saved_config=${SYCH_CONFIG-}
_saved_base=${SYCH_BASE-}
_saved_models=${SYCH_MODELS-}

if [ -f "${HOME}/.config/sych/env" ]; then
  # Export every assignment (provider keys, DB URL) for the child process.
  set -a
  # shellcheck disable=SC1091
  . "${HOME}/.config/sych/env"
  set +a
fi

[ -n "${_saved_db}" ] && SYCH_DATABASE_URL=${_saved_db}
[ -n "${_saved_config}" ] && SYCH_CONFIG=${_saved_config}
[ -n "${_saved_base}" ] && SYCH_BASE=${_saved_base}
[ -n "${_saved_models}" ] && SYCH_MODELS=${_saved_models}

if [ -n "${TOOLS}" ]; then
  # Prefer the in-repo config when present (DB/artifacts stay in the workspace,
  # so a read-only HOME cannot break the run).
  : "${SYCH_CONFIG:=${TOOLS}/sych-config/sych.yaml}"

  case "${SYCH_DATABASE_URL:-}" in
    "" | sqlite:"${HOME}"/*) SYCH_DATABASE_URL="sqlite:${TOOLS}/sych-data/sych.db" ;;
  esac
fi

: "${SYCH_CONFIG:=${HOME}/.config/sych/sych.yaml}"
: "${SYCH_MODELS:=deepseek_flash}"
: "${SYCH_BASE:=origin/main}"
: "${SYCH_DATABASE_URL:=sqlite:${HOME}/.config/sych/sych.db}"
export SYCH_DATABASE_URL SYCH_CONFIG SYCH_MODELS SYCH_BASE

if ! command -v sych >/dev/null 2>&1; then
  for bin in "${ROOT}/.tools/bin" "${MAIN_ROOT}/.tools/bin"; do
    if [ -x "${bin}/sych" ]; then
      export PATH="${bin}:${PATH}"
      break
    fi
  done
fi

if [ ! -f "${SYCH_CONFIG}" ]; then
  echo "review-sych: ${SYCH_CONFIG} is missing — copy docs/review/sych.example.yaml there and set the env names." >&2
  exit 2
fi

sych db migrate --config "${SYCH_CONFIG}" >/dev/null
exec sych review --config "${SYCH_CONFIG}" --repo "${ROOT}" --base "${SYCH_BASE}" \
  --models "${SYCH_MODELS}" --format markdown "$@"
