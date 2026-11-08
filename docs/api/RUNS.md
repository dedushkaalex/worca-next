# Runs API (T3.2)

Four endpoints over the run lifecycle (`docs/domain/run-lifecycle.md`), all under
the T3.1 foundation (request id, structured logging, one error envelope) and the
T1.8 error contract in `@worca-next/contracts`. Wire shapes live in
`packages/contracts/src/run.ts` (`RunDtoSchema`, `CreateRunInputSchema`,
`RunListQuerySchema`); the domain `Run` is mapped to the DTO at the server edge,
never published directly.

## `POST /api/runs` — create

Request body (`CreateRunInputSchema`):

```json
{ "prompt": "Add /search", "mock": false }
```

- `prompt` — required, non-empty string.
- `mock` — optional boolean. **Frozen D5:** the executor that honours mock runs
  lands in T5.1; until then `mock: true` is refused with a typed
  `422 UNPROCESSABLE` (never silently ignored). `mock: false`/omitted behave as
  a normal run.

Response: **201 Created**, `RunDto` body, `x-request-id` header.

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
`422 UNPROCESSABLE` (`mock: true` until T5.1).

## `GET /api/runs` — list

Query (`RunListQuerySchema`):

| query | semantics |
|---|---|
| `status` | optional; one of the nine `RUN_STATUSES` (`waiting`, `starting`, `working`, `needs-you`, `paused`, `interrupted`, `done`, `failed`, `cancelled`). An unknown value is a `400`. |
| `limit` | optional integer, `1..100` (`RUN_LIST_LIMIT_MAX`). Absent returns the **full** list (M1 renders it and filters client-side — runs-experience G9); an explicit limit caps the page. Out-of-range/non-integer values are a `400`. |
| `cursor` | **not part of M1.** No cursor contract exists yet (T3.8 owns pagination); the absence is deliberate, not an omission. |

Response: **200**, JSON array of `RunDto`, **newest-first** (`created_at DESC`,
`id COLLATE "C" DESC` tie-break — the repository's ordering contract). The
optional `status`/`limit` narrowing is applied by the handler over that ordered
list; without them the response is the full list (M1's client-side filtering
path, product G9).

Errors: `400 BAD_REQUEST` when `status`/`limit` do not decode.

## `GET /api/runs/:id` — fetch

Response: **200** `RunDto` for an existing run.

Errors: `404 NOT_FOUND` — `{ "error": "not found", "message": "run '<id>' not found", "code": "NOT_FOUND" }`;
`400` when `:id` is not a valid run id (path params did not decode).

## `POST /api/runs/:id/cancel` — cancel (frozen D2)

Cancel is a lifecycle event (`waiting|starting|working|needs-you|paused|interrupted → cancelled`).
It returns the **updated run**, not an empty acknowledgement:

- **200** `RunDto` with `status: "cancelled"`; `finishedAt` is set only for a run
  that had already started (a never-started `waiting` run gets no bookend), and
  `updatedAt` advances to the cancel instant.
- **409 CONFLICT** when the transition is illegal — terminal runs cannot be
  cancelled again: `{ "error": "conflict", "message": "run '<id>' cannot cancel from status '<status>'", "code": "CONFLICT" }`.
- **404 NOT_FOUND** when the id does not exist.

The cancel instant comes from the server clock; the client sends no body.

## Error envelope

Every failure uses the T1.8 envelope `{ error, message?, code? }` with the stable
codes `BAD_REQUEST` (400), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT`
(409), `UNPROCESSABLE` (422), `INTERNAL` (500). `422` was added for "understood
but refused" semantics (frozen D5 mock, and later template validation in T3.4).
Every response — success or envelope — carries `x-request-id`; failures log one
`http.error` event (`status`, `code`, `requestId`, never the cause/stack), per
`docs/api/FOUNDATION.md`.

## Tests

`apps/server/src/__tests__/runs.test.ts` drives the in-process `HttpRouter`
pipeline used by `ServerLive`: create→get→list round-trips, the 201 body and
header, the mock 422, status/limit validation 400s, cancel persistence,
repeated-cancel 409 and missing-run 404 envelopes.
`packages/db/src/__tests__/runs-repository.test.ts` covers the `update`
persistence cancel relies on (PGlite).
