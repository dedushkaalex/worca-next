#!/bin/sh
# Local CI gate — the same gates GitHub Actions runs, executed on this machine.
# Use it while Actions is unavailable (billing/spending limit) or before a PR.
#
#   pnpm ci:local              # verify + web e2e + Sych (base: origin/main)
#   pnpm ci:local -- <base>    # custom Sych base ref
#
# Sych needs a real profile/key: ~/.config/sych/env (SYCH_OPENCODE_GO_KEY) or
# the environment. Tool state (browsers, Sych DB/artifacts) is shared across
# worktrees through the main checkout's `.tools`, so a read-only HOME cannot
# break the run.
set -e

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "${ROOT}"

BASE=${1:-${SYCH_BASE:-origin/main}}

# Git worktrees share `.git`, but their `.tools` state usually lives in the main
# checkout; fall back there when a worktree has none of its own.
MAIN_ROOT=$(CDPATH= cd -- "$(git -C "${ROOT}" rev-parse --git-common-dir)/.." && pwd)

first_existing() {
  for candidate in "$@"; do
    if [ -e "${candidate}" ]; then
      printf '%s\n' "${candidate}"
      return 0
    fi
  done

  return 1
}

TOOLS_SYCH_CONFIG=$(first_existing "${ROOT}/.tools/sych-config/sych.yaml" "${MAIN_ROOT}/.tools/sych-config/sych.yaml" || true)
TOOLS_SYCH_DATA=$(first_existing "${ROOT}/.tools/sych-data" "${MAIN_ROOT}/.tools/sych-data" || true)
TOOLS_BROWSERS=$(first_existing "${ROOT}/.tools/ms-playwright" "${MAIN_ROOT}/.tools/ms-playwright" || true)

# Only export what actually exists; otherwise let review-sych.sh fall back to
# ~/.config/sych and Playwright to its default browser cache.
if [ -n "${TOOLS_SYCH_CONFIG}" ]; then
  export SYCH_CONFIG="${SYCH_CONFIG:-${TOOLS_SYCH_CONFIG}}"
fi

if [ -n "${TOOLS_SYCH_DATA}" ]; then
  export SYCH_DATABASE_URL="${SYCH_DATABASE_URL:-sqlite:${TOOLS_SYCH_DATA}/sych.db}"
fi

# Default to the shared workspace cache (never $HOME): reuse an existing cache
# when present, otherwise install into this checkout's .tools.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
  PLAYWRIGHT_BROWSERS_PATH="${TOOLS_BROWSERS:-${ROOT}/.tools/ms-playwright}"
fi
export PLAYWRIGHT_BROWSERS_PATH
mkdir -p "${PLAYWRIGHT_BROWSERS_PATH}"

echo "== verify =="
pnpm -w verify

echo "== playwright browsers (no-op when installed) =="
pnpm --filter @worca-next/web exec playwright install chromium

echo "== web e2e =="
pnpm -w e2e:web

echo "== sych (base: ${BASE}) =="
SYCH_BASE="${BASE}" ./scripts/review-sych.sh
