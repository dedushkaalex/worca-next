# Workflows API (T3.4)

Project-scoped workflow documents: the graph CRUD surface, the semantic
validator and its structured 422. Built on the T3.1 foundation
(`x-request-id`, one `http.error` per non-2xx, T1.8 envelope) and the T2.3
`workflows` schema (`docs/db/workflows-schema.md`). Wire types live in
`packages/contracts/src/workflow.ts`; the graph contract is
`packages/contracts/src/graph.ts`; graph rules are `docs/graph/` + the domain
`validateGraph` (V1–V31, `packages/domain/src/graph/validation.ts`).

## Endpoints

| method + path | success | failures |
|---|---|---|
| `POST /api/projects/:projectId/workflows` | **201** `WorkflowDto` | **400** payload decode; **404** project; **409** duplicate name in project; **422** invalid graph/issues |
| `GET /api/projects/:projectId/workflows` | **200** `WorkflowDto[]`, newest-first (`created_at DESC`, `id` tie-break) | **400** malformed project id; **404** project |
| `GET /api/workflows/:id` | **200** `WorkflowDto` | **400** malformed id; **404** |
| `PATCH /api/workflows/:id` | **200** `WorkflowDto` | **400** payload/params decode; **404**; **409** duplicate name or stale `expectedUpdatedAt`; **422** invalid graph |
| `DELETE /api/workflows/:id` | **204** (idempotent) | **400** malformed id |
| `POST /api/workflows/validate` | **200** `{ok, errors, warnings}` | **400** payload decode |

`WorkflowDto`: `{id, projectId, name, graph, createdAt, updatedAt}`. Graph
documents are stored/returned in their **canonical JSON** form (sorted `sessions`
keys, unknown settings keys kept — V17 warns, never strips).

### PATCH / optimistic concurrency (CAS)

PATCH requires `expectedUpdatedAt` (the `updatedAt` the client last saw) and
performs a compare-and-set on the row: if another writer changed the workflow in
between, the update is **409** with
`workflow '<id>' changed while the request was applied — retry` and **nothing is
written**. `name` and/or `graph` may be patched; omitted fields keep their stored
value. This is T3.4's CAS; the DB schema is unchanged (T2.3's
`workflows_times_ordered` CHECK still backs `updated_at >= created_at`).

## Graph validation and the 422 envelope

Create/PATCH decode the graph with `GraphTemplateSchema`, then run the domain
`validateGraph`. **Invalid graphs are never persisted** (the write happens only
after the validator is clean). The 422 body is the T1.8 envelope extended with
the structured issues:

```json
{
  "error": "unprocessable",
  "message": "workflow graph is invalid",
  "code": "UNPROCESSABLE",
  "issues": [
    { "code": "V5", "message": "wire 'w1' starts at unknown node 'n_missing'", "wireId": "w1" },
    { "code": "V12", "message": "or node 'n_or' needs an integer arity between 2 and 8 (got 1)", "nodeId": "n_or" }
  ]
}
```

`issues[]` mirrors the domain `Issue`: `code`, `message`, and optional
`nodeId`/`wireId`/`wireIds`/`portId`/`sessionId`/`incomplete`. Messages are
single-line and truncated (≤240 chars); no stack, schema internals or raw client
control characters reach the envelope or the logs. Error codes are the validator
rules (`V1`–`V31`); `GRAPH_SHAPE` is produced by the contract-decode gate when the document is not a
`GraphTemplate` at all; the repository boundary's own input refusals surface as
`WORKFLOW_GRAPH`/`WORKFLOW_NAME` issues when they cannot be attributed to a
validator rule. A `times` refusal (the server-generated timestamp/CHECK) is a
logged storage fault (**500**), not a client-fixable 422.

`POST /api/workflows/validate` is the persistence-free twin: it returns the same
validator output as **200** `{ok, errors, warnings}` (warnings included) so the
composer can lint a draft before saving.

### Registry-aware validation (agent/script nodes)

`validateGraph` receives a **registry-backed `portsFn`** on every create/patch/
validate call (`portsFnForGraph` in the application layer, v0 registry in
`docs/domain/agent-registry.md`):

- `task/end/and/or/combine` ports come from the shared domain flow-port table;
- keyed `agent`/`script` nodes resolve their sidecar ports from the registry
  (`WORCA_AGENTS_DIR`); an unknown key resolves as `{known:false}` and becomes a
  structured **V4** issue in the same 422 envelope;
- V5 (undeclared ports) and V12 (gate arity/unwired inputs) therefore run on the
  HTTP path, where earlier revisions only checked the port-independent rules;
- the validate endpoint is registry-aware as well (200 + `{ok, errors, warnings}`).

With no `WORCA_AGENTS_DIR` configured the registry is empty, so graphs using
`agent`/`script` nodes are refused with V4 until the deployment ships its
agents; a `task → end` trunk is unaffected. Fixing the old no-ports expectation
in the route tests is part of T5.5b (the V15 "unreachable" warning no longer
applies to a correctly ported trunk).

## Other errors

- **409 duplicate name** (`workflows_project_name_key`): a workflow name is
  unique **inside its project**; two projects may both have "release".
- **404 project** for a workflow id under an unknown project (create/list); a
  missing workflow is 404 on get/patch.
- **DELETE** is idempotent (204 also when absent), like projects; deleting the
  project cascades its workflows (`ON DELETE CASCADE`).
- Storage failures are logged (with cause) and answered as the bare
  `{error:"internal error", code:"INTERNAL"}` 500.

## Tests

- `apps/server/src/__tests__/workflows.test.ts` — route-level CRUD, list order,
  V5/V12/GRAPH_SHAPE 422 with issues and no persistence, validate endpoint,
  duplicate 409, CAS rename + stale 409, PATCH invalid graph leaves the row,
  missing project/workflow 404, idempotent delete, 400 wire errors, request id.
- `apps/server/src/__tests__/workflows-v10.test.ts` — V10 through the
  application validator with a ports-registry stub.
- `packages/db/src/__tests__/workflows-*.test.ts` — T2.3 repository suite:
  canonical graph round-trip, ordering, uniqueness, timestamps.
- `apps/server/src/__tests__/projects-cascade.test.ts` — project delete FK
  cascade (the workflow rows are project-scoped content).
