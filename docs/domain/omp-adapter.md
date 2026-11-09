# OMP (oh-my-pi) engine adapter

OMP is the single real engine of M1: it runs the user's own provider
subscriptions (GPT/DeepSeek/Claude profiles) through the `omp` CLI. The adapter
implements the `EngineAdapter` port (`packages/engines/src/omp-adapter.ts`) — the
domain, the run lifecycle and the API never see OMP frames. Verified against
`omp 18.16.0` (RPC protocol v1, v2 chunk framing).

## Command and transport

Spawned argv (never a shell string):

```
omp --mode rpc --no-title [--cwd <dir>] [--session-dir <dir>]
    [--resume <id> | --restore <session-file>]
    [--model <m>] [--smol <m>] [--slow <m>] [--plan <m>]
    [--thinking <level>] [--max-time <dur>] [--max-cost <usd>]
    [--tools a,b,c | --no-tools] [--approval-mode <mode>]
    [--profile <name>] [<extra args>]
```

- stdin JSONL commands: `{"type":"negotiate_protocol","protocolVersion":2}`,
  `get_state` (session id/file capture), then
  `{"type":"prompt","message":"<prompt>"}`; `abort` on cancellation.
- stdout JSONL frames: `ready` → `status/starting`; `agent_start` →
  `status/working`; `tool_execution_start` → `progress`; `prompt_result` →
  `done` (`completed`/`aborted`/`failed`); `get_state` response →
  `artifact` (`kind: "session"`, `path` = session file/id). `message_update` /
  `message_end` text snapshots are folded into the final `done.message` (no
  per-token events in the neutral vocabulary).
- **v2 framing**: a logical frame larger than 1 MiB arrives as `rpc_chunk`
  frames (`chunkId/index/count/byteLength/base64 data`); the decoder reassembles
  them (1 MiB physical frame cap, 64 MiB reassembled cap) and rejects interrupted
  or oversized sequences. v1 frames pass through.
- stderr is captured separately (8 KiB tail) and only used in error messages,
  never mixed into JSON.

## Model roles and config

`EngineRequest.config` is validated by `OmpConfigSchema` at the adapter boundary
(invalid config = typed `EngineError/protocol`). Supported keys:
`cwd`, `sessionDir`, `resume`, `restore`, `model`, `smol`, `slow`, `plan`,
`thinking` (`off|minimal|low|medium|high|xhigh|max|auto`), `maxTime`, `maxCost`,
`tools`, `noTools`, `approvalMode`, `profile`, `extraArgs`.
`extraArgs` is the T5.3 guardrails seam: the compiler can add `--config`
overlays, hooks/extensions and tool/approval flags without touching the adapter.

**Auth ownership**: OMP reads credentials from its own profiles/subscription
logins. The adapter never passes API keys, never reads OMP's credential store,
and only forwards a non-secret `OMP_PROFILE` name when a profile is configured.

**Child environment**: the spawned `omp` process inherits the server's
`process.env` unchanged; the adapter adds only `OMP_PROFILE` when `profile` is
configured. Credentials therefore stay OMP-native (profile store / subscription
login) and are never copied into `EngineRequest.config`, but every environment
variable visible to the server is visible to the child too. Operators are
responsible for the environment they expose to the server; M1 does not scrub or
redesign child-env inheritance.

Validation rejects a negative `maxCost`, a `maxTime` that is neither a positive
number of seconds nor a duration string such as `10m`/`1h30m`, and `tools`
combined with `noTools` — all as typed `EngineError/protocol`.

## Sessions and resume

The adapter declares `capabilities.resume: true`. On a session it writes
`get_state` and emits the captured session file/id as a session artifact; the
executor can persist that ref on the run. Recovery uses the same config keys:
`resume` → `--resume <id>` (continue a session) and `restore` →
`--restore <session-file>` (resume and continue unfinished work). A missing or
foreign session ref is OMP's own error on spawn/start, surfaced as a typed
`EngineError`.

## Failure mapping

| event | neutral result |
|---|---|
| `prompt_result.completed` | `done/done` (message = last assistant text); then the stream ends |
| `prompt_result.aborted` | `done/cancelled`; then the stream ends |
| `prompt_result.error` (provider, non cost-cap) | `done/failed` + error message; then the stream ends **successfully** (no second terminal event and no `EngineError`) |
| `prompt_result.error.code = cost_cap` / exit 3 | `EngineError/non-zero-exit` ("cost limit reached"), no `done` event |
| process exits without a `prompt_result` | `EngineError/non-zero-exit` (exit code in the message; exit 0 becomes "OMP ended without a prompt_result") |
| binary missing / spawn ENOENT | `EngineError/spawn-failed` |
| invalid JSON, malformed reassembly, bad chunk sequence, oversized line/frame | `EngineError/protocol` (a typed stream failure, never a defect) |

Every non-cost-cap `prompt_result` is terminal: the adapter emits exactly one
`done` event and ends the stream without an additional failure. A cost-cap
result is deliberately *not* translated to `done`; it ends as the typed
cost-limit error above.

`--max-time` is passed through to OMP; the adapter does not synthesize a
terminal event for it. If OMP reports `prompt_result.aborted`, the run ends
`done/cancelled`; if the process exits without a `prompt_result`, the
no-terminal-frame rule applies (`EngineError/non-zero-exit`). `--max-cost` is
the explicit cost stop (exit 3 → typed error, no silent success).
Abort closes stdin politely, then escalates SIGTERM → SIGINT → SIGKILL with
bounded 2 s/1 s/1 s grace, so no orphan process survives; aborting an unknown or
finished run is a no-op and abort is idempotent.

## Doctor (manual preflight)

`ompDoctor` (`packages/engines/src/omp-preflight.ts`) checks the binary, the
version (`>= 18`) and that `--mode rpc` exists, with actionable errors:

```
bin/omp-doctor        # or: node --experimental-strip-types -e "…ompDoctor()…"
```

CI never executes `omp`: every contract test runs against a recorded JSONL
transcript and a fake spawner (`__tests__/fixtures/omp-rpc-success.jsonl`). The
real smoke test is opt-in only:

```
WORCA_OMP_SMOKE=1 pnpm exec vitest run packages/engines/src/__tests__/omp-smoke.test.ts
```

The user runs real sessions locally; the adapter never touches the network in
CI and never stores provider keys.

## Version pinning

Protocol v2 chunk framing, `ready` fields and `prompt_result`/`session_settled`
semantics were verified against OMP 18.16.0. The `setProtocolVersion`/frame
caps come from OMP's RPC docs; a future OMP major re-records the fixture and
re-runs the doctor minimum. Any frame the adapter cannot translate is ignored
(forward compatible); malformed/oversized frames are typed protocol errors.

## Guardrails hand-off (T5.3)

T5.3 compiles guardrail profiles to: `--tools` (capability allowlist),
`--auto-approve`, `--approval-mode` (`always-ask|always-ask-cached|write|yolo`)
and `--no-extensions`/`--no-skills` via `extraArgs`. The exact mode → argv
mapping, precedence and the non-sandbox warning are in
[`docs/domain/guardrails.md`](./guardrails.md). T5.3 added the `autoApprove`
(`--auto-approve`) config field to the adapter; the compiler adds no further
flags: it produces a validated `OmpConfig` and the adapter still owns argv.

## Wiring into the execution path (T5.2b)

`apps/server` selects the engine per run from the persisted `runs.engine` pin:
`mock` → `MockEngineLive`, `omp` → `OmpEngineLive`, dispatched by
`engineRouterLive` (`packages/execution/src/engine-router.ts`). The router is the
`EngineAdapter` inside `ExecutionLive`; an unknown/missing pin fails the session
with a typed `EngineError/protocol`, never a defect. `mock: true` runs the
deterministic mock; every other create persists `runs.engine = "omp"`.

### Per-run OMP config (server env)

| env | default | meaning |
|---|---|---|
| `WORCA_OMP_CWD` | server `process.cwd()` | working directory OMP edits |
| `WORCA_OMP_SESSION_DIR` | `<cwd>/.worca/sessions` | session root; each run gets `<root>/<runId>` (never shared) |
| `WORCA_OMP_MODEL` / `_SMOL` / `_SLOW` / `_PLAN` | OMP defaults | model roles (`--model/--smol/--slow/--plan`) |
| `WORCA_OMP_THINKING` | OMP default | `off\|minimal\|low\|medium\|high\|xhigh\|max\|auto` |
| `WORCA_OMP_MAX_TIME` | none | OMP `--max-time` (e.g. `15m`) |
| `WORCA_OMP_MAX_COST` | none | OMP `--max-cost` USD; reaching it exits 3 → typed `EngineError` |
| `WORCA_OMP_GUARDRAILS` | `normal` | default guardrail set for runs that do not pass `CreateRunInput.guardrails` (`permissive\|normal\|strict`; an unrecognized value logs one startup warning and falls back to `normal`) |

Auth stays OMP-native: the server never reads or passes provider keys. A
non-mock create is checked once against the cached `ompDoctor` (binary present,
version ≥18, `--mode rpc`); failure answers `422 UNPROCESSABLE` with the
actionable reason and creates nothing.

### Manual-run recipe (user)

```sh
# 1) OMP on the server host (once): install + login a provider
omp --version                       # must be >= 18
omp login                           # or use an existing OMP profile
omp --mode rpc                      # sanity: prints a `ready` frame, Ctrl-C to exit

# 2) Start the API server (it runs the OMP adapter; no keys in Worca)
export WORCA_OMP_CWD="$PWD"                  # repo OMP should work in
export WORCA_OMP_SESSION_DIR="$HOME/.worca/sessions"
export WORCA_OMP_MAX_TIME=15m WORCA_OMP_MAX_COST=2   # optional guards
pnpm --filter @worca-next/server dev          # API on http://127.0.0.1:4317

# 3) Create a real run (web: turn "Mock engine" off; CLI: omit --mock)
pnpm --filter @worca-next/cli dev -- run --prompt "Reply with exactly: ok"
# or: pnpm --filter @worca-next/cli dev -- run --prompt "..." --engine omp

# 4) Inspect it
pnpm --filter @worca-next/cli dev -- runs show <id>
curl -s http://127.0.0.1:4317/api/runs/<id> | jq .status
ls "$WORCA_OMP_SESSION_DIR/<id>"             # OMP session files for that run
# OMP UI: open the session from `omp` with --resume <sessionId|file> or --restore <file>
```

Non-mock runs are not durable yet (T5.1b-2): no outbox/recovery, the session
lives in the server process; `worca runs show` reflects the persisted status.
