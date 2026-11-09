# Runs API (T3.2)

Four endpoints over the run lifecycle (`docs/domain/run-lifecycle.md`), all under
the T3.1 foundation (request id, structured logging, one error envelope) and the
T1.8 error contract in `@worca-next/contracts`. Wire shapes live in
`packages/contracts/src/run.ts` (`RunDtoSchema`, `CreateRunInputSchema`); the domain `Run` is mapped to the DTO at the server edge,
never published directly.

## Workflow-run activation (T5.5a, additive)

`POST /api/runs` accepts two optional M2 fields next to `prompt`/`mock`/`guardrails`:

| field | meaning |
|---|---|
| `workflowId` | run the workflow's **frozen graph**; project is derived from the workflow |
| `projectId` | project context for a prompt-only run (must exist → otherwise 404) |

With `workflowId` the create:

1. loads the workflow (404 unknown), validates the canonical graph with the agent
   registry ports (`validateGraph`, including V4/V5/V10/V12) — invalid graph →
   **422** with `issues[]`;
2. refuses M2.0-unsupported features (`script` nodes, sessions, `roleReview`,
   `ask` forms, `expands` ports) → **422** `issues[]` with code `UNSUPPORTED_FEATURE`
   and `nodeId`;
3. freezes the canonical graph JSON into `runs.graph_snapshot` and its sha256 into
   `runs.graph_snapshot_hash`; **neither changes after create**, even if the
   workflow is edited or deleted (provenance columns have no FK, D-M2-7);
4. writes the waiting run + its start command in one transaction (T5.1b-2 outbox)
   and dispatches inline.

`RunDto` gains optional `workflowId`, `projectId`, `graphSnapshotHash` and `engine`
(`mock|omp`); prompt-only responses keep their M1 shape (no new fields).

`GET /api/runs/:id/steps` → **200** `StepDto[]` (oldest-first `created_at, id`;
404 unknown run; `[]` until the executor materialises steps in T5.5c). `StepDto`:
`{id, runId, nodeExecutionId, nodeId, state pending|running|done|failed|skipped|cancelled,
attempt, cycle, availableAt, createdAt, updatedAt}` — lease fields never leave the
server.

`run_events.type` vocabulary is extended (contract only, producers in T5.5c):
`step | artifact | approval | loop | warning` with typed payload schemas
(`STEP_EVENT_PAYLOAD_SCHEMA`, … in `packages/contracts/src/run-event.ts`).

## `GET /api/runs/:id/events` — persisted timeline (T3.9)

Query parameters (validated at the API edge; invalid values are a `400`):

| param | meaning | default |
|---|---|---|
| `after` | exclusive `sequence` cursor: return events with `sequence > after` | — (from the beginning) |
| `limit` | page size, `1..200` | `50` |

Response: **200** `RunEventDto[]`, **ascending `sequence`**. `sequence` is per-run
and gap-free for a single status writer; the log is append-only. `after` is the
polling cursor (the client stores the last `sequence`; `after=<last>` returns
only newer events). A run with no events yet returns `[]` (not 404); events live
for the run's lifetime and are removed by the run's cascade delete. Unknown run
→ `404`.

`RunEventDto` (additive wire type; the internal `schemaVersion` stays server-side):

```json
{
  "eventId": "ev-…",
  "runId": "5c0d…",
  "sequence": 0,
  "type": "created",
  "occurredAt": "2026-11-08T12:00:00.000Z",
  "payload": { "status": "waiting" }
}
```

`nodeExecutionId` is present on executor events (`step`/`artifact`/`approval`);
`type` is one of `created|started|status|progress|done|step|artifact|approval|loop|warning`.
Typed payload shapes: `CREATED_EVENT_PAYLOAD_SCHEMA` (`created` is `{status}`;
legacy rows may still carry `prompt`), `STEP_EVENT_PAYLOAD_SCHEMA`, `ARTIFACT_EVENT_PAYLOAD_SCHEMA`,
`APPROVAL_EVENT_PAYLOAD_SCHEMA`, `LOOP_EVENT_PAYLOAD_SCHEMA`,
`WARNING_EVENT_PAYLOAD_SCHEMA` in `packages/contracts/src/run-event.ts`; the wire
keeps `payload` as a JSON record so unknown future keys are forward-compatible.

CLI inspection (`worca runs events`, executor-contract §16) is a follow-up
ticket after T3.9; the read API is the M2.0 deliverable, and no UI/WS is added
here (T3.5/T6.2c own that).

## `POST /api/runs` — create

Request body (`CreateRunInputSchema`):

```json
{ "prompt": "Add /search", "mock": false, "guardrails": "strict" }
```

- `prompt` — required, non-empty string.
- `guardrails` — optional `"permissive" | "normal" | "strict"` (T5.3). Absent
  means the server default (`WORCA_OMP_GUARDRAILS` or `normal`). Invalid values
  are a `400 BAD_REQUEST`; the mode is compiled to OMP tools/approval at session
  start (see `docs/domain/guardrails.md`). Mock runs accept it but ignore it.
- `mock` — optional boolean. `mock: true` runs the deterministic mock engine;
  `mock: false`/omitted runs the real **OMP** engine (`runs.engine = "omp"`).
  A non-mock create is preflighted: if `omp` is missing/too old the API answers
  `422 UNPROCESSABLE` with the doctor hint (`OMP engine unavailable: …`) and
  creates nothing. See `docs/domain/omp-adapter.md#wiring-into-the-execution-path-t52b` for server env.

Response: **201 Created**, `RunDto` body, `x-request-id` header. The DTO's
optional `guardrails` field echoes the effective guardrail mode (T5.3) for runs
created by this server process; it is absent for legacy rows / after a restart.

```json
{
  "id": "5c0d…",
  "prompt": "Add /search",
  "status": "waiting",
  "createdAt": "2026-11-08T12:00:00.000Z",
  "updatedAt": "2026-11-08T12:00:00.000Z"
}
```

A created run is always `waiting`; `startedAt`/`finishedAt` appear only once the
lifecycle sets them.

Errors: `400 BAD_REQUEST` (body does not decode — e.g. empty prompt, non-JSON),
`422 UNPROCESSABLE` (the real OMP engine is unavailable: doctor failed).

## `GET /api/runs` — list

No query parameters in M1. The response is the **full** list, **newest-first**
(`created_at DESC`, `id COLLATE "C" DESC` tie-break — the repository's ordering
contract). Frozen product decision G9: the web renders the full list and filters
**client-side**; a server-side `status`/`limit`/`cursor` pagination surface is
T3.8's work (`docs/product/runs-experience.md` §4 G9, `docs/product/priorities.md`).
This endpoint therefore deliberately has no `status`, `limit` or `cursor`
parameters — their absence is the frozen M1 contract, not an omission.

Response: **200**, JSON array of `RunDto`.

## `GET /api/runs/:id` — fetch

Response: **200** `RunDto` for an existing run.

Errors: `404 NOT_FOUND` — `{ "error": "not found", "message": "run '<id>' not found", "code": "NOT_FOUND" }`.
`:id` is an opaque string on the wire; an unknown value is simply a 404.

## `POST /api/runs/:id/cancel` — cancel (frozen D2)

Cancel is a lifecycle event (`waiting|starting|working|needs-you|paused|interrupted → cancelled`).
It returns the **updated run**, not an empty acknowledgement:

- **200** `RunDto` with `status: "cancelled"`; `finishedAt` is set only for a run
  that had already started (a never-started `waiting` run gets no bookend), and
  `updatedAt` advances to the cancel instant.
- **409 CONFLICT** for two distinct cases, same code, readable from `message`:
  - illegal transition — terminal runs cannot be cancelled again:
    `{ "error": "conflict", "message": "run '<id>' cannot cancel from status '<status>'", "code": "CONFLICT" }`;
  - lost compare-and-set (another writer changed the run first):
    `{ "error": "conflict", "message": "run '<id>' changed while the request was applied — retry", "code": "CONFLICT" }` —
    re-read the run and decide from its fresh state. Both cases share
    `CONFLICT`; this **exact** retry message is the stable discriminator
    (pinned by the server test and used by `docs/product/cli-journey.md`).
- **404 NOT_FOUND** when the id does not exist.

The cancel instant comes from the server clock; the client sends no body. As
with pause, a session-abort failure after the status transition is logged and the
`cancelled` state stands (never a 500 for an applied control action).

## `POST /api/runs/:id/pause` — pause (T3.10a)

Pause is a lifecycle event (`starting|working|needs-you → paused`); the current
engine session is aborted and its trailing events are discarded. Returns **200**
`RunDto` with `status: "paused"`. If the session abort itself fails after the
status transition, the `paused` state stands and the failure is logged (the
control action is not reported as a 500).

- **409 CONFLICT** when the run is not in a pausable status (D-M2-4, strict):
  `{ "error": "conflict", "message": "run '<id>' cannot pause from status '<status>'", "code": "CONFLICT" }`
  (pausing an already-paused run is this case). A lost compare-and-set uses the
  same retry message as cancel.
- **404 NOT_FOUND** when the id does not exist.

## `POST /api/runs/:id/resume` — resume (T3.10a)

Resume re-arms a paused run: the lifecycle event moves it back to `waiting` and
the normal executor path claims it again (the response is the pre-start
snapshot, like create). M1 starts a fresh engine session; full OMP `--restore`
continuation is T5.5d. Returns **200** `RunDto` (`status: "waiting"`).

- **409 CONFLICT** when the run is not paused:
  `{ "error": "conflict", "message": "run '<id>' cannot resume from status '<status>'", "code": "CONFLICT" }`
  (M1 ships the strict paused-only rule from the T3.10a task; the §4.4 M2 table
  also lists `interrupted → working`, which the executor wiring will enable with
  T5.5d.)
- **404 NOT_FOUND** for an unknown id.

M1 best-effort fallback: if re-arming the engine fails (or the bounded settle
still holds the claim), the `waiting` transition stands, the failure is logged,
and the response reports the applied state; the executor retry policy for that
window is T5.5d work.

## `GET /api/runs/:id/artifacts` — list (T5.5e)

**200** `ArtifactDto[]` newest-first (`created_at DESC, id DESC`): `id`, `runId`,
`nodeExecutionId` (nullable), `kind` (`task|output|verdict|log|diff|session|
approval-feedback`), `mediaType` (nullable), `byteSize`, `sha256`, `attempt`,
`createdAt`. Storage paths are never exposed. 404 for an unknown run.

## `GET /api/runs/:id/artifacts/:artifactId/content` — bytes (T5.5e)

Streams the stored bytes with `Content-Type` from the artifact media type
(`text/markdown`, `application/json`, `text/plain`, `text/x-diff`,
`application/octet-stream`), `Content-Disposition: inline; filename="…"` and
`X-Worca-Sha256`. 404 when the run or artifact is unknown, or when the artifact
belongs to another run. Traversal refs are refused by the store.

## Error envelope

Every failure uses the T1.8 envelope `{ error, message?, code? }` with the stable
codes `BAD_REQUEST` (400), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT`
(409), `UNPROCESSABLE` (422), `INTERNAL` (500). `422` is used when the real OMP engine is unavailable (doctor failure, with an
actionable hint), when the isolated worktree/copy for a project/workflow run
cannot be prepared (nothing is persisted), and for graph/template validation in
T3.4.
Every response — success or envelope — carries `x-request-id`; failures log one
`http.error` event (`status`, `code`, `requestId`, never the cause/stack), per
`docs/api/FOUNDATION.md`.

## Tests

`apps/server/src/__tests__/runs.test.ts` drives the in-process `HttpRouter`
pipeline used by `ServerLive`: create→get→list round-trips, the 201 body and
header, the OMP-unavailable 422 (+ exactly one `http.error` and nothing created), the full
list payload, repo CAS on cancel, started-run `finishedAt`, repeated-cancel 409
and missing-run 404 envelopes (each logging exactly one `http.error`). The
newest-first ordering contract itself is pinned in
`packages/db/src/__tests__/runs-repository.test.ts` for **both** the SQL and the
in-memory repository.
`packages/db/src/__tests__/runs-repository.test.ts` covers the `update`
persistence cancel relies on (PGlite).
