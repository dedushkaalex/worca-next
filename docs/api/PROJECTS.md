# Projects API (T3.3)

Four endpoints over the project registry, all under the T3.1 foundation (request
id, structured logging, one error envelope) and the T1.8 error contract in
`@worca-next/contracts`. Wire shapes live in `packages/contracts/src/project.ts`
(`ProjectDtoSchema`, `CreateProjectInputSchema`); the domain `Project` from
`@worca-next/domain` is mapped to the DTO at the server edge, never published
directly. Name/path rules are the domain policy
(`docs/domain/project-policy.md`); storage is `docs/db/projects-schema.md`.

## `POST /api/projects` — create

Request body (`CreateProjectInputSchema`):

```json
{ "name": "Worca", "workspacePath": "/Users/me/code/worca" }
```

Both fields are required non-empty strings at the wire level; the **domain
policy** then normalizes and validates them (trim, 1–80 code points, no control
chars or path separators in the name; absolute POSIX/drive/UNC path, no `..`,
canonical form, 1–4096 code points).

Response: **201 Created**, `ProjectDto`, `x-request-id` header.

```json
{
  "id": "6f1c…",
  "name": "Worca",
  "workspacePath": "/Users/me/code/worca",
  "createdAt": "2026-11-08T12:00:00.000Z"
}
```

Errors:

- **400 `BAD_REQUEST`** — the body does not decode (`name`/`workspacePath` missing
  or empty at the wire level, non-JSON body). Envelope:
  `{ "error": "invalid request", "message": "body did not decode", "code": "BAD_REQUEST" }`.
- **422 `UNPROCESSABLE`** — the domain policy refused the value. The message
  carries the **exact reason** (stable tokens a client can branch on):
  - name: `project name '<name>' is invalid: empty|too-long|path-separator|control-char`
  - path: `workspace path '<path>' is invalid: empty|too-long|not-absolute|traversal|control-char|device-path|leading-slash|unc-incomplete|windows-segment`
- **409 `CONFLICT`** — the canonical `workspacePath` already belongs to another
  project (the T2.2 UNIQUE identity anchor):
  `{ "error": "conflict", "message": "project for workspace path '<path>' already exists", "code": "CONFLICT" }`.
  Name uniqueness is **not** enforced (a display label, not identity); see
  `docs/db/projects-schema.md`.

## `GET /api/projects` — list

No query parameters in M1. Response: **200**, JSON array of `ProjectDto`,
**newest-first** by `created_at DESC` with the `id` tie-break — the repository's
ordering contract (`docs/db/projects-schema.md`). Pagination is a later ticket;
the full list is the frozen M1 surface (the web client filters client-side, G9).

## `GET /api/projects/:id` — fetch

`:id` is a UUID (`ProjectIdSchema`). Response: **200** `ProjectDto`.

Errors:

- **400 `BAD_REQUEST`** — the path id is not a UUID (path decode failure).
- **404 `NOT_FOUND`** — `{ "error": "not found", "message": "project '<id>' not found", "code": "NOT_FOUND" }`.

## `DELETE /api/projects/:id` — delete (idempotent)

Response: **204 No Content** (empty body), always for a well-formed UUID — also
when the project does not exist. **Idempotent by contract**: retries are safe,
and the endpoint does not reveal whether the id existed (no existence leak, no
read-then-delete race). This matches the repository's documented idempotent
`delete` (`docs/db/projects-schema.md`).

Deleting a project **cascades its workflows**: `workflows.project_id` is
`FOREIGN KEY … ON DELETE CASCADE` (migration `0005_create_workflows`), so no
orphan rows remain; the cascade is covered by a PGlite integration test.

Errors: **400 `BAD_REQUEST`** for a malformed UUID path parameter.

`PATCH` is deliberately deferred: no M1 product flow edits a project (the name is
a label and the path is the identity anchor); an update contract will come with
the settings work.

## Error envelope

Unchanged from T1.8/T3.1 (`{ error, message?, code? }`, 400/404/409/422/500). Every
response carries `x-request-id`; every non-2xx is logged as exactly one
`http.error` event with the envelope code (never a cause, payload or stack).

## Tests

`apps/server/src/__tests__/projects.test.ts` — route-level, real in-process
router: create/normalize (201 + DTO + request id), each policy 422 reason
(name/path), decode 400, path-unique 409 mapping, list ordering, get 200/404,
malformed-id 400, idempotent delete + 404 after, request-id presence.
`apps/server/src/__tests__/projects-repository-integration.test.ts` — PGlite:
real UNIQUE → `ProjectPathConflict`, workflow FK cascade, newest-first ordering.
