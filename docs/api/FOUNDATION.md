# API foundation (T3.1)

Three cross-cutting contracts every endpoint inherits: instance identity,
request correlation and structured request logging. They are implemented in
`apps/server/src/{identity.ts,api/request-id.ts,api/observability.ts}` and wired
once in `ServerLive`.

## Request id contract

Header: `x-request-id`.

| client sends | server does |
|---|---|
| absent | mints a UUID, returns it in the response header |
| valid id | echoes it **unchanged** in the response header (no trimming) |
| malformed | answers `400` with the standard envelope and a **fresh** minted id in the response header (the bad id is never echoed) |

Grammar: same as the instance id — 8–128 characters from `[A-Za-z0-9._:-]`
(`OPAQUE_ID_PATTERN` in `@worca-next/contracts`). An explicitly empty header is
malformed; the server never trims, so what it accepts and logs is the header
value it received (note: HTTP stacks may strip optional whitespace around a
field value before the server sees it — that is transport normalization, not a
server-side trim). The 400 body:

```json
{ "error": "invalid request", "message": "x-request-id must be 8-128 chars of [A-Za-z0-9._:-]", "code": "BAD_REQUEST" }
```

Every response (success, envelope, 404, 400, and the 500 for an uncaught
defect — the error middleware answers defects itself so the outer observability
layer still sets the header and logs the request) carries `x-request-id`, so a
client trace and the server logs join on one value. The value is also provided
to the request effect as the `RequestId` service, which is what the error
middleware and handlers log.

The observability middleware is registered **before** the error middleware in the
global layer list; global middleware wraps in reverse registration order, so it
sees the final response (and its status) after error envelopes are built. The
composition lives in one place (`ApiFoundationLayer` in `server.ts`), shared by
`ServerLive` and the tests.

## `GET /api/identity`

```json
{ "instanceId": "6f1c…", "service": "worca-next", "version": "0.0.0" }
```

Schema: `InstanceIdentitySchema` (`packages/contracts/src/instance.ts`).
`instanceId` is branded (`InstanceId`) and validated by the shared `OPAQUE_ID_PATTERN`.
It is built once at startup: `WORCA_INSTANCE_ID` wins when set (invalid value
fails startup), otherwise a UUID is minted; `version` is
`npm_package_version` when launched via a package script, else `0.0.0`. The
identity is stable for the process lifetime, so clients can pin/route to one
instance and correlate logs.

## Structured request logging

Effect logging only (no `console`), two events:

- `http.request` — exactly one per request, with annotations
  `{ requestId, method, path, status, durationMs }`. `path` is the URL path
  without the query string. A request rejected for a malformed `x-request-id`
  still gets this access line (`status: 400`), so log volume matches request
  volume.
- `http.error` — one per failed request, with annotations
  `{ requestId, method, path, status, durationMs, errorCode }`, where
  `errorCode` is the T1.8 envelope code (`BAD_REQUEST`, `NOT_FOUND`, `CONFLICT`, `FORBIDDEN`,
  `UNPROCESSABLE`, `INTERNAL`). It never carries the cause, the payload or a stack — internals
  stay out of the logs and out of the 500 body. Uncaught defects are answered by
  the error middleware as `{ error: "internal error", code: "INTERNAL" }`, so
  they also get one `http.error` + one access line and the header.

Classified router failures (bad path/query/body decode, unknown route) are
logged by the error middleware; the malformed-request-id 400 is logged by the
observability middleware itself (error line + access line); typed endpoint failures whose envelope
`HttpApi` builds from the error schema (e.g. a missing run) are logged by the
producer through `logApiFailure` before failing, so every non-2xx response has
exactly one `http.error` event.

Log sample (JSON logger annotation shape):

```json
{"level":"INFO","message":"http.request","annotations":{"requestId":"client-trace-12345678","method":"GET","path":"/api/health","status":200,"durationMs":1}}
{"level":"WARN","message":"http.error","annotations":{"requestId":"trace-error-12345678","method":"GET","path":"/api/runs/…","status":404,"durationMs":2,"errorCode":"NOT_FOUND"}}
```

## Error envelope

Unchanged from T1.8 (`{ error, message?, code? }`, 400/403/404/409/422/500); the
foundation adds the correlation header and the log code, not a new body shape.
The runs endpoints are documented in `docs/api/RUNS.md`.
Tests assert envelope + header consistency on a 404 and on a decode 400.

## Tests

`apps/server/src/__tests__/foundation.test.ts` drives the in-process
`HttpRouter.toWebHandler` pipeline (same routing/encoding as `ServerLive`) with
a capture `Logger`: echo/mint/reject of the request id, the identity body and
its stability, access-log fields, error-log code/fields (and absence of extra
annotations), envelope consistency, and the happy-path response header set.
`apps/server/src/__tests__/api.test.ts` keeps the existing envelope/route tests,
now through the same middleware stack.

Endpoint contracts: [RUNS.md](RUNS.md) (run lifecycle),
[PROJECTS.md](PROJECTS.md) (project registry, 400/404/409/422/500 mapping, delete
semantics) and [WORKFLOWS.md](WORKFLOWS.md) (graph CRUD, validator 422 issues,
CAS patch, idempotent delete).

## Machine-readable contract

`GET /openapi.json` (OpenAPI 3.1) and `GET /docs` (Scalar UI) are generated from
the same `Api` value; contract tests and the no-generated-client decision are
documented in [OPENAPI.md](OPENAPI.md).
