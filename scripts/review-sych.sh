#!/bin/sh
# Real Sych review on DeepSeek Flash.
# Secrets live outside the repository: environment variables, optionally loaded
# from ~/.config/sych/env (chmod 600). Nothing here prints a secret.
set -e

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

# Explicit caller values win over the shared env file below.
_saved_db=${SYCH_DATABASE_URL-}
_saved_config=${SYCH_CONFIG-}

if [ -f "${HOME}/.config/sych/env" ]; then
  # shellcheck disable=SC1091
  . "${HOME}/.config/sych/env"
fi

[ -n "${_saved_db}" ] && SYCH_DATABASE_URL=${_saved_db}
[ -n "${_saved_config}" ] && SYCH_CONFIG=${_saved_config}

: "${SYCH_CONFIG:=${HOME}/.config/sych/sych.yaml}"
: "${SYCH_MODELS:=deepseek_flash}"
: "${SYCH_BASE:=origin/main}"
: "${SYCH_DATABASE_URL:=sqlite:${HOME}/.config/sych/sych.db}"
export SYCH_DATABASE_URL SYCH_CONFIG SYCH_MODELS SYCH_BASE

if ! command -v sych >/dev/null 2>&1; then
  export PATH="${ROOT}/.tools/bin:${PATH}"
fi

# Prefer the in-repo local config when present (keeps DB/artifacts inside the workspace).
if [ -f "${ROOT}/.tools/sych-config/sych.yaml" ]; then
  SYCH_CONFIG="${ROOT}/.tools/sych-config/sych.yaml"
  : "${SYCH_DATABASE_URL:=sqlite:${ROOT}/.tools/sych-data/sych.db}"
  export SYCH_DATABASE_URL
fi

if [ ! -f "${SYCH_CONFIG}" ]; then
  echo "review-sych: ${SYCH_CONFIG} is missing — copy docs/review/sych.example.yaml there and set the env names." >&2
  exit 2
fi

sych db migrate --config "${SYCH_CONFIG}" >/dev/null
exec sych review --config "${SYCH_CONFIG}" --repo "${ROOT}" --base "${SYCH_BASE}" \
  --models "${SYCH_MODELS}" --format markdown "$@"
