# Executor v1 — acyclic scheduler over per-node engine sessions (T5.5c)

Status: **M2.0** (T5.5c). Loops, human gates, approval wiring and OMP `--restore`
are T5.5d/T3.10; artifact storage/read API is T5.5e; worktree-per-run is T5.6.
Source: `packages/execution/src/workflow-executor.ts` (service),
`packages/execution/src/workflow/{scheduler,prompt,agent-session,node-runner,lifecycle,store,outcome}.ts`
(pure scheduler + protocols). Contract: `docs/product/executor-contract.md` §5–§7, §10–§13.

## 1. Entry point

`InProcessExecutionBackend.start` loads the run and asks `RunsRepository.snapshotOf`.
A run with a frozen `graph_snapshot` is executed by `WorkflowExecutor.run`; every
other (prompt-only/M1) run keeps the single-session path. The backend forks the
executor fiber; `cancel` calls `WorkflowExecutor.cancel` and then `engine.abort`.

The executor transitions `waiting → starting → working` (the writer makes the
timestamp strictly monotonic), runs waves, and finishes with `done` (End reached)
or `failed` (quiescence, node failure, crash). `pipeline_steps` is the
denormalised snapshot; `run_events` is the timeline.

## 2. Scheduler (pure, `workflow/scheduler.ts`)

- `planOf(graph)` is a deterministic topological order (Kahn, min node id tie
  break). A cycle is a typed result → the run fails with a warning; loop graphs
  are T5.5d. `launchOrder` is the wave/creation order.
- Edges have delivery state `waiting | delivered | not-fired`; outputs are fired
  by the node's `when` condition (`always` default, `blocking`, `clean`) and an
  optional `wire.config.outcome` filter against the parsed node outcome.
- Flow nodes settle inline in launch order: `task` fires in wave 0, `end` fires
  when `result` is delivered, `and`/`combine` require all settled+delivered,
  `or` fires the first declared delivered input and not-fires the rest. An agent
  whose required input settled as `not-fired` is `skipped` (branch not chosen).
- Waves repeat while an agent is ready; agent nodes only are executed, bounded
  by `WORCA_EXECUTOR_MAX_PARALLEL` (default **1**, 1–8), dispatch in launch order.

## 3. Step lifecycle

Before the first wave, `pipeline_steps` is materialised for **all** nodes:
`pending`, `attempt=0`, `cycle=0`, `nodeExecutionId='<nodeId>@0'`, `available_at=now`
(§5.2). Transitions: `pending→running→done|failed|cancelled`,
`pending→skipped`, `running→pending` (pause). Each transition appends a `step`
event (payload: nodeId, nodeExecutionId, kind, state, attempt, cycle, timestamps,
plus `outcome`/`blocking`/`firedPorts`/`firedPaths` on done). `node_execution_id`
is stable per attempt; failed is terminal for the run (M2 has no in-place retry).

## 4. Per-node session

`AgentRegistry` resolves the agent (body, ports, verdict flag, runner type).
`workflow/prompt.ts` builds the exact §7 prompt: `## Workflow context`,
`## Original request` (always, D-M2-5), `## What to do`, `## Upstream input`
(paths + digest), `## Upstream digest` (≤500 chars per input), `## Ports (this run)`
with absolute output paths in the run-store, and a mandatory outcome-block
instruction. The Loop section is omitted (acyclic).

Outputs are allocated **before** the session:
`<WORCA_RUN_STORE ?? workdir/.worca/runs>/<runId>/nodes/<nodeExecutionId>/<port>.<md|json|txt>`
(`void` → no file; `verdict` → `verdict.json`). The session starts through
`EngineAdapter` with `sessionKey='<runId>#<nodeExecutionId>'` and
`config={cwd, sessionDir}` merged over the per-run OMP config (cwd =
`runs.workdir_path ?? WORCA_OMP_CWD`, guardrails from T5.3 apply). Engine
`artifact` events (e.g. the OMP session file) become `artifacts` rows; output
files become `output` artifacts (size + sha256), `task.md` the `task` artifact.

After `done`, the final message must contain one fenced JSON block
`{"outcome":"<label>","summary":"..."}`. Missing/invalid block → step fails
(`MISSING_OUTCOME`); engine failure → `ENGINE_FAILED`; missing declared output →
`MISSING_OUTPUT:<port>`; invalid JSON output → `INVALID_OUTPUT:<port>`; a missing
or broken `verdict.json` for a verdict agent → `INVALID_VERDICT`. The parsed
outcome names the edge outcome; `when:blocking` uses the verdict severity
(`critical|major` ⇒ blocking).

## 5. Failure / cancel / pause / resume

- **Fail fast:** the first failed step → run `failed` with a `warning` event
  naming the node; pending steps become `skipped`; sessions are aborted.
- **Quiescence (D-M2-1):** no running/ready node and End not reached → run
  `failed`, warning lists unsatisfied node ids, pending steps `skipped`.
- **Cancel:** `WorkflowExecutor.cancel` sets the run control, aborts sessions,
  marks running steps `cancelled` and pending `skipped`; the API/writer owns the
  run `cancelled` transition (backend calls executor then engine abort).
- **Pause/resume (T3.10 seam):** `pause` stops scheduling, aborts sessions and
  returns running steps to `pending` with a `paused` step event (attempt
  unchanged); `resume` re-runs the scheduler and restarts pending steps (M1
  approximation — no OMP `--restore`; T5.5d). No HTTP route exists yet.
- **Restart recovery:** T5.1b-2 turns stale live runs into `interrupted`; a
  resumed executor keeps done/skipped terminal steps, replays `step`/`artifact`
  evidence (fired ports, outcome, blocking) from `run_events`, and re-runs
  pending/running nodes.

## 6. Events

`step` for every transition (including flow nodes), `artifact` when files are
registered (T5.5e exposes the API), `warning` for quiescence/crash/failure,
`done`/`status` through the single `RunStatusWriter`. Sequence is gap-free per
run (`RunEventsRepository.appendNext`); `GET /api/runs/:id/steps` serves the
denormalised view.

## 7. Out of scope / deferred

Loops (`cycle>1`, loop wires), human approval gates, answer wiring, `needs-you`
pause semantics, OMP `--restore/--resume`, artifact content/read API, worktree
preparation (T5.6; cwd falls back to `WORCA_OMP_CWD`), UI. `when` helpers live in
the executor until T5.5d moves them to `packages/domain`.
