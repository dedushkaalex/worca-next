# OpenAPI contract

The HTTP API publishes a machine-readable OpenAPI 3.1 document and a browser UI.
Both are generated from the same `Api` value that serves the routes, so they
cannot drift from the implementation by construction.

## Endpoints

| What | URL | Notes |
|---|---|---|
| OpenAPI document | `GET /openapi.json` | OpenAPI 3.1, `info.title = "Worca Next API"` |
| Scalar docs UI | `GET /docs` | interactive reference over the document |

Base URL in M1 is the server origin (`http://127.0.0.1:4317` by default); there is
no authentication and no API-version prefix beyond the `/api` path segment.

## Source of truth

`apps/server/src/api/index.ts` composes `Api` from the group classes in
`apps/server/src/api/{system,runs,projects,workflows}.ts`. Each group declares its
endpoints, payloads, success and error envelopes with `@worca-next/contracts`
Effect Schemas. `HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" })`
turns that value into both the router and the document; the Scalar layer consumes
the same value. Nothing is handwritten twice.

## No generated client

We deliberately do **not** generate a client: `apps/web` and `apps/cli` already
depend on `@worca-next/contracts` (the same Effect Schemas) and decode responses
with `Schema.toCodecJson`. A generated client would be a second, weaker copy of
the same types and would add a codegen step to the gate for no gain. The document
is for third-party consumers, tooling and review, not for our own callers.

## Keeping it in sync

1. Add or change the endpoint in the group class (schemas, statuses, envelopes).
2. Run the contract tests in `apps/server/src/__tests__/openapi.test.ts`:
   - the document is OpenAPI 3.1 and matches the frozen operation inventory;
   - every operation has a unique `operationId`;
   - `GET /openapi.json` serves the same paths as `OpenApi.fromApi(Api)`;
   - `GET /docs` serves the Scalar page.
3. Update the inventory in that test **and** this file when the public surface
   changes — the test failing is the reminder, not a formality.

The inventory currently covers: system (`/api/health`, `/api/identity`), runs
(create/list/get/steps/events/cancel/pause/resume), projects (create/list/get/delete), workflows
(project-scoped create/list, item get/patch/delete, `/api/workflows/validate`).

## Consuming it

```sh
curl -s http://127.0.0.1:4317/openapi.json | jq '.paths | keys'
open http://127.0.0.1:4317/docs
```

Generate a client for another language with any OpenAPI 3.1 generator against
that URL; treat the document as the public contract and the shared Effect Schemas
as this repository's compile-time view of it.
