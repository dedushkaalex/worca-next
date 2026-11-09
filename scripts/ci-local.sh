#!/bin/sh
# Local CI gate — the same gates GitHub Actions runs, executed on this machine.
# Use it while Actions is unavailable (billing/spending limit) or before a PR.
#
#   pnpm ci:local              # verify + web e2e + Sych (base: origin/main)
#   pnpm ci:local -- <base>    # custom Sych base ref
#
# Sych needs a real profile/key: ~/.config/sych/env (SYCH_OPENCODE_GO_KEY) or
# the environment. The database and artifacts stay inside the workspace so a
# read-only HOME cannot break the run.
set -e

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "${ROOT}"

BASE=${1:-${SYCH_BASE:-origin/main}}

: "${SYCH_DATABASE_URL:=sqlite:${ROOT}/.tools/sych-data/sych.db}"
: "${SYCH_CONFIG:=${ROOT}/.tools/sych-config/sych.yaml}"
: "${PLAYWRIGHT_BROWSERS_PATH:=${ROOT}/.tools/ms-playwright}"
export SYCH_DATABASE_URL SYCH_CONFIG PLAYWRIGHT_BROWSERS_PATH

echo "== verify =="
pnpm -w verify

echo "== web e2e =="
pnpm -w e2e:web

echo "== sych (base: ${BASE}) =="
SYCH_BASE="${BASE}" ./scripts/review-sych.sh
