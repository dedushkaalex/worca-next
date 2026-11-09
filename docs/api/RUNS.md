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

The cancel instant comes from the server clock; the client sends no body.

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
