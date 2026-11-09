# ADR-0001: Modular monorepo with Domain-Driven Design

- Status: accepted (2026-11-07, enforcement applied in the coding standard)
- Reference: local `~/coding/bankai` (same stack: Effect 4, oxlint/oxfmt, pglite, pnpm+catalog, lefthook, turbo, `apps/server/src/modules/*`)

## Context

The baseline `worca-cc` is a 842k-line JS monolith: 680 modules in `src/core`,
a 42k-line `ui/public/app.js`, a DB singleton imported by 58 modules, no types
and no lint. The rewrite must be modular, typed and testable without losing the
external contracts (465 HTTP routes, 75 tables, 28 CLI commands, file formats).

## Decision

### Workspace layout

```
apps/server        Effect HttpApi + WS + static UI hosting
apps/cli           effect/cli (bin: worca)
apps/web           React 19 + Vite 8 + shadcn/ui
packages/contracts Shared kernel: Effect Schema types, ids, errors, file formats
packages/domain    Pure domain modules, one folder per bounded context
packages/db        Postgres/PGlite schema, migrations, repositories
packages/engines   claude/codex/copilot/cursor adapters (Effect services)
packages/parity    old-vs-new comparators
tools/oxlint-plugin House lint rules
```

### Bounded contexts

`runs` (pipeline lifecycle, steps, artifacts) · `workflows` (graph, agents,
scripts) · `projects` (registry, worktrees, folder copies) · `engines` (model
harnesses) · `guardrails` (policy sets) · `schedules` · `platform` (db, http,
telemetry) · `parity` (equivalence evidence).

### Layers inside a context

```
domain/          entities, value objects, invariants, policies, domain errors
application/     use cases; depends on domain + ports only
infrastructure/  repository adapters, git/fs/process, DB, external clients
api/             HTTP handlers / CLI commands; thin translation only
__tests__/       colocated with the unit they test
```

### Dependency rule

`api -> application -> domain` and `infrastructure -> domain` (via ports).
`domain` imports only `packages/contracts` + `effect` core: no DB, no HTTP, no
filesystem, no other context's domain. Cross-context calls go through
application ports or domain events, never domain-to-domain imports.

### Enforcement

- `import/no-cycle` (error) and `no-restricted-imports` for `packages/domain/src/**`
  (bans `@worca-next/db`, `effect/http*`, `effect/sql*`, `node:*`).
- `max-lines` 300, `max-lines-per-function` 80, `complexity` 10, `max-params` 3,
  `max-statements` 15, `max-depth` 3 — all `error`.
- `pnpm lint` runs `scripts/lint-gate.mjs`: every diagnostic blocks except the
  documented allowlist `effecttsgo(unstable-api-usage)`.
- `pnpm verify` (typecheck + lint gate + `effect-tsgo diagnostics --strict` + tests)
  is what lefthook pre-push and CI run.
- Login/no-`any`/no non-null assertion are errors from day one.

### Tests

Vitest 5 + `@effect/vitest` for Effect code; Playwright for UI; Stryker for
mutation testing of critical domain modules. Domain tests need no DB and no
network: repositories are replaced by in-memory adapters.

## Consequences

- Every new file has an obvious home; reviewers can reject a layering breach by
  path alone.
- The first ported module (`packages/domain/src/graph`) is the template.
- Size/complexity limits are debt with a visible, per-module plan, not a switch
  flipped at the end.
