# Run lifecycle

The one stored lifecycle for a run: nine statuses, ten events, one static
transition table (`packages/domain/src/runs/lifecycle.ts`). The UI's derived
words (`ready`, `stopped`, `in-review`, `merged`) are presentation state and are
never stored.

## Statuses

| status | meaning |
|---|---|
| `waiting` | created, not started (schedule/ticket/queue) |
| `starting` | engine picked it up, work not yet running |
| `working` | the pipeline runs |
| `needs-you` | the run asked the person a question |
| `paused` | parked by a person or a guardrail, resumable |
| `interrupted` | stopped mid-run, resumable |
| `done` | finished successfully (terminal) |
| `failed` | finished with an error (terminal) |
| `cancelled` | cancelled before finishing (terminal) |

`queued`/`running` were the pre-T1.9 names; migration `0002_run_lifecycle`
rewrites them to `waiting`/`working` (and rejects new rows carrying them).

## Events

`start`, `progress`, `ask`, `answer`, `pause`, `resume`, `interrupt`, `finish`,
`fail`, `cancel`.

## Pause / resume (T3.10a)

- `pause` is legal from the live statuses `starting`, `working`, `needs-you` and
  moves the run to `paused`; any other source is a forbidden transition (the API
  answers **409**, D-M2-4).
- `resume` from `paused` moves the run back to **`waiting`**, and the normal
  executor path claims it again (`start` → `starting` → `working`). Resuming a
  run that is not paused is forbidden (**409**).
- Pausing moves the status through the single writer first, then the engine
  session is aborted (bounded wait for its stream to end). The session's trailing
  events (including the adapter's `done`) are ignored while the run is `paused`,
  so a pause can never end as `cancelled`/`done`.
- M1 approximation: resume starts a **fresh** engine session — full OMP
  `--restore` continuation (the interrupted turn) lands with T5.5d. The sessions
  table/config needed for a true continuation is T5.5d work.
- `paused` is not a live status: a paused run has no running session and must be
  excluded from stale-active recovery when the outbox recovery scan (T5.1b-2)
  lands (`listStaleActive` takes the status set; callers pass only live statuses).
  **Deferred to T5.1b-2**: there is no recovery scan on this base yet, so the
  exclusion is a documented requirement for that ticket, not code here.
- The API resume endpoint is **paused-only** (strict D-M2-4, T3.10a). The domain
  table also allows `interrupted --resume--> working`; that path is not exposed by
  the M1 endpoint and stays for the T5.5d executor wiring.

## Transition table

| from \ event | start | progress | ask | answer | pause | resume | interrupt | finish | fail | cancel |
|---|---|---|---|---|---|---|---|---|---|---|
| `waiting` | `starting` | – | – | – | – | – | – | – | – | `cancelled` |
| `starting` | – | `working` | – | – | `paused` | – | `interrupted` | – | `failed` | `cancelled` |
| `working` | – | `working` | `needs-you` | – | `paused` | – | `interrupted` | `done` | `failed` | `cancelled` |
| `needs-you` | – | – | – | `working` | `paused` | – | `interrupted` | – | `failed` | `cancelled` |
| `paused` | – | – | – | – | – | `waiting` | – | – | `failed` | `cancelled` |
| `interrupted` | – | – | – | – | – | `working` | – | – | `failed` | `cancelled` |
| `done` / `failed` / `cancelled` | terminal — every event is refused | | | | | | | | | |

## Invariants (`transitionRun`)

- **Terminal immutability** — no event leaves `done`, `failed` or `cancelled`.
- **needs-you only from working** (`ask`); `answer` only from `needs-you`.
- **paused/interrupted only from live states** (`starting`, `working`, `needs-you`).
- **Monotonic timestamps** — every transition requires `at >= max(updatedAt,
  startedAt, finishedAt)`; `updatedAt` becomes `at`. `startedAt` is set on first
  entering a live state and never moves. `finishedAt` is set on a terminal
  transition of a run that had started; a run cancelled straight from `waiting`
  has neither bookend (only `updatedAt` records the cancellation).
- **Typed refusals** — a pair outside the table fails with `RunTransitionError`
  (`reason: "forbidden"`) and a stale timestamp with `reason: "timestamp"`; both
  travel in the Effect error channel, nothing is thrown.
- Statuses and events are contract unions (`RunStatus`, `RunEvent`); the runtime
  never accepts an unknown one (the boundaries decode with their schemas first).

## Persistence

Migration `0002_run_lifecycle` replaces the `runs_status_check` with the nine
statuses and adds `started_at`, `finished_at`, `updated_at` (`updated_at` is
`NOT NULL`, backfilled from `created_at`; `started_at`/`finished_at` are
backfilled for legacy rows: non-waiting rows get `started_at = created_at`,
`done`/`failed` also get `finished_at = created_at`). The repository writes and
ISO-projects all three bookends and round-trips every status. Migration
`0003_runs_indexes` adds the operational indexes; columns, constraints and index
rationale are documented in [runs-schema.md](../db/runs-schema.md).

Concurrency note: monotonicity and bookends are enforced in memory by
`transitionRun`; a compare-and-set (`WHERE updated_at = $expected`) at the
repository boundary is T3.2's work.
