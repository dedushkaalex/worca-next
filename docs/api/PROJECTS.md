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

Both fields are required strings that must be non-empty and within the contract
limits at the **wire level** (name 1–80 code points, path 1–4096). The **domain
policy** then normalizes/validates them: it trims, rejects control/zero-width
characters, path separators in a name, relative/traversal/device paths, Windows
alias segments, and returns the canonical stored form.

Response: **201 Created**, `ProjectDto`, `x-request-id` header.

```json
{
  "id": "6f1c…",
  "name": "Worca",
  "workspacePath": "/Users/me/code/worca",
  "createdAt": "2026-11-08T12:00:00.000Z"
}
```

### Errors

**400 `BAD_REQUEST` — wire decode** (the body does not match the request schema;
the domain policy never runs). Examples: missing field, `name: ""`,
`workspacePath: ""`, name longer than 80 code points, path longer than 4096,
non-JSON body. Exact body (the `kind` reflects the decoded location):

```json
{ "error": "invalid request", "message": "payload did not decode", "code": "BAD_REQUEST" }
```

A malformed path parameter is the same 400 with `"message": "params did not decode"`.

**422 `UNPROCESSABLE` — domain policy refusal** (the wire shape was valid, the
policy refused the value). The message carries the **exact reason token** and a
sanitized excerpt (control characters become `?`, long values are truncated — no
raw control characters reach the HTTP message or the logs):

- name (`project name '<excerpt>' is invalid: <reason>`): `empty` (after trim,
  e.g. `"   "`), `path-separator`, `control-char`;
- path (`workspace path '<excerpt>' is invalid: <reason>`): `empty` (after trim,
  e.g. `"   "`), `not-absolute`, `traversal`, `control-char`, `device-path`,
  `leading-slash`, `unc-incomplete`, `windows-segment`.

The `too-long` and wire-`empty` cases never reach the policy: they are the 400
class above. Route tests cover **each** 422 reason token and the 400 class.

**409 `CONFLICT` — duplicate canonical workspace path** (the T2.2 UNIQUE identity
anchor); the SQLSTATE/constraint mapping is owned by `projects-repository`, so no
schema knowledge leaks into the application layer:

```json
{ "error": "conflict", "message": "project for workspace path '<path>' already exists", "code": "CONFLICT" }
```

Name uniqueness is **not** enforced (a display label, not identity); see
`docs/db/projects-schema.md`.

**500 `INTERNAL` — storage defect.** Non-constraint storage failures are logged
with their cause and answered with the bare envelope
`{ "error": "internal error", "code": "INTERNAL" }` (no internal text, no stack).

## `GET /api/projects` — list

No query parameters in M1. Response: **200**, JSON array of `ProjectDto`,
**newest-first** by `created_at DESC` with the `id` tie-break — the repository's
ordering contract (`docs/db/projects-schema.md`). Server-side pagination/filtering
is deliberately out of the M1 surface (the web client renders and filters the full
list); a paged list is a later ticket, not an omission of this one.

## `GET /api/projects/:id` — fetch

`:id` is a UUID (`ProjectIdSchema`). Response: **200** `ProjectDto`.

Errors: **400 `BAD_REQUEST`** (`params did not decode`) for a malformed UUID;
**404 `NOT_FOUND`** —
`{ "error": "not found", "message": "project '<id>' not found", "code": "NOT_FOUND" }`.

## `DELETE /api/projects/:id` — delete (idempotent)

Response: **204 No Content** (empty body), always for a well-formed UUID — also
when the project does not exist. **Idempotent by contract**: retries are safe and
the endpoint does not reveal whether the id existed (no existence leak, no
read-then-delete race), matching the repository's documented idempotent `delete`
(`docs/db/projects-schema.md`).

Deleting a project **cascades its workflows**: `workflows.project_id` is
`FOREIGN KEY … ON DELETE CASCADE` (migration `0005_create_workflows`), so no
orphan rows remain; covered by a PGlite test (`projects-cascade.test.ts`). A
storage failure during delete (e.g. a permission problem) is logged and answered
as the 500 INTERNAL envelope above.

Errors: **400 `BAD_REQUEST`** for a malformed UUID path parameter.

`PATCH` is deliberately deferred: no M1 product flow edits a project (the name is
a label and the path is the identity anchor); an update contract will come with
the settings work.

## Error envelope

Unchanged from T1.8/T3.1 (`{ error, message?, code? }`, 400/404/409/422/500). Every
response carries `x-request-id`; every non-2xx is logged as exactly one
`http.error` event with the envelope code — never a cause, payload or stack — and
client-supplied values are sanitized/truncated before they appear in a message.

## Tests

- `apps/server/src/__tests__/projects.test.ts` — route-level: create/normalize
  (201 + DTO + request id), each 422 reason token, list ordering, get 200,
  malformed-id 400, idempotent delete + 404 after, request-id presence.
- `apps/server/src/__tests__/projects-errors.test.ts` — exact envelopes: the 400
  wire classes (`payload`/`params did not decode`), a sanitized 422 message, and
  the bare 500 INTERNAL.
- `apps/server/src/__tests__/projects-logging.test.ts` — exactly one `http.error`
  with the right `errorCode` for 422/409/404/500; no cause text in the logs.
- `apps/server/src/__tests__/projects-cascade.test.ts` — PGlite: workflow FK
  cascade on delete.
- `packages/db/src/__tests__/projects-repository.test.ts` — SQL mapping of the
  UNIQUE workspace path to the typed repository conflict.

Constraint-name mapping is pinned on PGlite; Postgres parity lives in the
T2.7 dual-database suite. `ProjectsRepository` deletes cannot fail on FK/permission
in the current schema (cascade only); if that changes, the failure remains a
logged 500.
