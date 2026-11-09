# OMP + harness: manual testing guide (M2.0 freeze)

This is the hand-off script for testing the real OMP engine end‑to‑end after the
M2.0 freeze (T5.5a–e, T5.6, T3.9, T6.2c‑1/2, T5.3, T5.1b‑2, T5.2b merged).

## 0. Prerequisites

- `omp >= 18` installed and authenticated in **your own terminal** (the agent
  sandbox cannot write `~/.omp`):
  ```sh
  omp --version
  omp models            # pick a model id from your GPT/DeepSeek subscriptions
  ```
- `pnpm` deps installed (`pnpm install`), Node per `.nvmrc`.
- A project directory the agent may work in (a git repo gives worktree
  isolation; a plain directory uses the copy fallback).

## 1. Environment

Put this in a shell you control (values are examples):

```sh
cd ~/coding/worca-cc/worca-next

export WORCA_OMP_CWD="$PWD"                     # fallback cwd when a run has no workdir
export WORCA_OMP_SESSION_DIR="$HOME/.worca/sessions"
export WORCA_OMP_MODEL="<model-id-from-omp-models>"   # optional
export WORCA_OMP_THINKING="medium"                     # optional
export WORCA_OMP_MAX_TIME="15m"                        # optional
export WORCA_OMP_MAX_COST="2"                          # optional USD cap
export WORCA_OMP_GUARDRAILS="normal"                   # permissive|normal|strict

export WORCA_AGENTS_DIR="$PWD/.tools/manual/agents"     # REQUIRED for workflow runs
export WORCA_WORKTREES_DIR="$PWD/.tools/manual/worktrees"
export WORCA_STORE_DIR="$PWD/.tools/manual/store"       # artifacts (local FS)
export WORCA_EXECUTOR_MAX_PARALLEL="2"                  # optional, default 1?
export PORT=4317
```

`WORCA_AGENTS_DIR` layout (one `<key>.meta.json` + optional `<key>.md` per agent):

```
.tools/manual/agents/
  writer.meta.json
  writer.md
```

`writer.meta.json`:

```json
{
  "metaVersion": 2,
  "key": "writer",
  "displayName": "Writer",
  "description": "Writes a short text.",
  "color": "blue",
  "domain": "test",
  "order": 1,
  "runnerType": "producer",
  "inputs": [{ "id": "in", "type": "md", "required": true }],
  "outputs": [{ "id": "out", "type": "md", "filename": "out.md" }],
  "portSummary": "in → out",
  "sideEffect": "memory"
}
```

`writer.md`: the system prompt/body, e.g. `You are a deterministic writer…`

## 2. Start the server

```sh
node --experimental-strip-types apps/server/src/main.ts
# or: pnpm --filter @worca-next/server dev
```

Health: `curl -s localhost:4317/api/health`. PGlite data is in‑memory by default,
so restarting the server clears projects/workflows/runs.

## 3. Create project → workflow → run

```sh
BASE=http://127.0.0.1:4317/api
PROJECT=$(curl -s -X POST "$BASE/projects" -H 'content-type: application/json' \
  -d "{\"name\":\"manual\",\"workspacePath\":\"$PWD/your-project\"}")
PID=$(echo "$PROJECT" | jq -r .id)

# graph: task → agent(writer) → end
WF=$(curl -s -X POST "$BASE/projects/$PID/workflows" -H 'content-type: application/json' -d '{
  "name":"manual-flow",
  "graph":{
    "version":2,
    "nodes":[
      {"id":"n_task","kind":"task","x":0,"y":0},
      {"id":"n_work","kind":"agent","key":"writer","x":100,"y":0},
      {"id":"n_end","kind":"end","x":200,"y":0}
    ],
    "wires":[
      {"id":"w1","from":{"node":"n_task","port":"task"},"to":{"node":"n_work","port":"in"}},
      {"id":"w2","from":{"node":"n_work","port":"out"},"to":{"node":"n_end","port":"result"}}
    ]
  }
}')
WFID=$(echo "$WF" | jq -r .id)

# REAL OMP run: omit mock (default = omp)
RUN=$(curl -s -X POST "$BASE/runs" -H 'content-type: application/json' \
  -d "{\"prompt\":\"Write one sentence about Worca.\",\"workflowId\":\"$WFID\",\"projectId\":\"$PID\"}")
RID=$(echo "$RUN" | jq -r .id)
```

Notes:
- `mock: true` runs the deterministic engine (good for UI/harness); agent nodes
  will fail with `MISSING_OUTPUT` because the mock writes no files. Use a
  `task → end` graph for a fully green mock run.
- Non‑mock creation runs `ompDoctor` first: missing/old `omp` → `422` with a hint
  and nothing is persisted.
- The workflow snapshot is frozen at create; a later graph PATCH does not change
  an existing run.

## 4. Watch the run

```sh
curl -s "$BASE/runs/$RID" | jq '{status,workflowId,graphSnapshotHash,engine}'
curl -s "$BASE/runs/$RID/steps" | jq '.[] | {nodeExecutionId,state,attempt,cycle}'
curl -s "$BASE/runs/$RID/events?limit=100" | jq '.[] | {sequence,type,nodeExecutionId,payload}'
curl -s "$BASE/runs/$RID/artifacts" | jq '.[] | {kind,nodeExecutionId,mediaType,byteSize,sha256}'
curl -s "$BASE/runs/$RID/artifacts/<artifactId>/content"   # raw bytes
```

Events cursor: `?after=<lastSequence>&limit=50` (ascending, append-only).
Artifacts kinds: `task`, `output`, `verdict`, `log`, `session`, `diff`.

Per‑node OMP session files: `ls "$WORCA_OMP_SESSION_DIR/<runId>"` (the adapter
keeps them there; the `session` artifact stores a metadata pointer, not a copy).

## 5. UI

```sh
VITE_API_BASE_URL=http://127.0.0.1:4317/api pnpm dev:web
```

Open `http://127.0.0.1:5175/runs` → the run → sections:

- **Overview / Activity**: status, facts, steps with states and attempts,
  Pause/Resume (strict `409` when the run already changed).
- **Timeline**: persisted events (step/artifact/loop/warning), cursor‑driven.
- **Artifacts**: grouped by node; text/json/diff render in `<pre>`, binary and
  >2 MiB download; per‑artifact errors.
- **Changes**: shown only when a `diff.patch` artifact exists (worktree run).

## 6. Failure / control scenarios

- Cancel: `POST /api/runs/:id/cancel` (or UI) → running step `cancelled`,
  remaining `skipped`, run `cancelled`.
- Pause/resume: `POST /api/runs/:id/pause|resume`; paused runs are not touched
  by the stale‑recovery scan.
- Restart the server while `starting|working`: recovery marks the run
  `interrupted`; the executor can be re‑armed for graph runs (M2.0 approximation
  — full OMP `--restore` resume is T5.5d).
- Quiescence without `end` → `failed` + `warning QUIESCED_WITHOUT_END` (D‑M2‑1).
- Missing/invalid outcome block from the model → step `failed` with
  `MISSING_OUTCOME` (the prompt always carries the required block).

## 7. Not in M2.0 (expected gaps)

- Loops, human approval gates, `answer` endpoint (T5.5d / T3.10b).
- WebSocket push (polling only), workflow editor, chat, schedules.
- Typed event payload decoding in the web ACL; approval events are read‑only.
- CLI `runs events`/`runs artifacts` commands (API only; frozen CLI table).
