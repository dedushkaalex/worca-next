# Research: worca-next conventions, bankai reference, and the gaps a coding standard must close

- Date: 2026-11-07
- Repo state: `worca-next` at commit `468926e` (branch `main`, remote `origin` present)
- Method: read-only inspection. No file was modified except this one; no dependency was
  installed; nothing was committed. Verification commands were executed against the
  installed `node_modules` (results quoted below).
- Paths: worca-next paths are relative to the repo root. The reference repo is
  `~/coding/bankai` (referred to as "bankai" below), which ADR-0001 already names as
  the reference implementation of the same stack.

Verification baseline actually observed while writing this report:

| Command | Result |
| --- | --- |
| `effect-tsgo tsc -p tsconfig.json` | exit 0 |
| `effect-tsgo diagnostics --project tsconfig.json --strict` | 19/19 files, 0 errors, 0 warnings, 0 messages |
| `effect-tsgo oxlint .` | **89 warnings, 0 errors, exit 0** |
| `oxfmt --check .` | 41 files, clean |
| `vitest run` | 5 files / 28 tests passed |

---

## 1. Current worca-next conventions

### 1.1 Layout and DDD structure

Declared in `docs/adr/0001-modular-ddd.md`:

- Workspace layout: `apps/server`, `apps/cli`, `apps/web`, `packages/contracts`,
  `packages/domain`, `packages/db`, `packages/engines`, `packages/parity`,
  `tools/oxlint-plugin`.
- Bounded contexts: `runs`, `workflows`, `projects`, `engines`, `guardrails`,
  `schedules`, `platform`, `parity`.
- Layers inside a context: `domain/`, `application/`, `infrastructure/`, `api/`,
  `__tests__/`.
- Dependency rule: `api -> application -> domain`, `infrastructure -> domain` (via
  ports); `domain` imports only `packages/contracts` + `effect` core; cross-context
  calls through application ports or domain events.
- Enforcement claimed: `import/no-cycle` + "layer import bans in `.oxlintrc.json`",
  strict `effect-tsgo diagnostics`, and a warn-to-error ratchet on size limits.

Actual tree (`find packages apps -type f`):

```
apps/server/src/{api,handlers,server,main}.ts
apps/server/src/__tests__/api.test.ts
packages/contracts/src/{index,graph,agent}.ts
packages/contracts/test/graph.test.ts
packages/domain/src/index.ts
packages/domain/src/graph/{validation.ts,__tests__/validation.test.ts}
packages/domain/src/runs/{run,policy}.ts
packages/db/src/{index,client,migrations,runs-repository}.ts
packages/db/src/__tests__/runs-repository.test.ts
tools/oxlint-plugin/src/{index.js,padding-around-multiline-statements.js,__tests__/...}
```

So in practice: contexts are folders under `packages/domain/src/<context>/`, the
"layers inside a context" (`domain/application/infrastructure/api`) do not exist, and
`apps/server` is a flat four-file app with no `modules/` directory. The
`apps/server/src/modules/<context>/` layout that ADR-0001 points at in bankai was not
copied. `apps/cli`, `apps/web`, `packages/engines`, `packages/parity` do not exist yet.

### 1.2 Effect service / layer style

- Service declaration: hand-written interface inside the service, constructor inlined
  into the layer — `packages/db/src/runs-repository.ts:23-61`:

  ```ts
  export class RunsRepository extends Context.Service<
    RunsRepository,
    {
      readonly insert: (run: Run) => Effect.Effect<void, SqlError>
      readonly findById: (id: RunId) => Effect.Effect<Option.Option<Run>, SqlError>
      readonly list: Effect.Effect<ReadonlyArray<Run>, SqlError>
    }
  >()("worca-next/db/RunsRepository") {
    static readonly layer = Layer.effect(RunsRepository, Effect.gen(function* () { ... }))
    static readonly layerMemory = Layer.effect(...)
  }
  ```

  Layers are static members of the service class, named `layer` and `layerMemory`.
  There is no `make` constructor, and the service shape is not derived from the
  implementation (`Effect.Success<typeof make>` is unused).
- Layer factories are plain functions returning `Layer`: `PgliteLive(dataDir?)`,
  `PgLive(config)`, `DbLive(options)` (`packages/db/src/client.ts:7-27`),
  `ServerLive(options)` (`apps/server/src/server.ts:16`), plus module-level constants
  `ApiRoutes` and `DocsRoute`.
- Effect operator style: `Effect.gen(function* () { ... })` for construction,
  `Effect.fn("Name.op")(...)` for traced repository methods
  (`runs-repository.ts:36,43`), `Effect.fn(function* ...)` for handler groups
  (`apps/server/src/handlers.ts:16`), `Effect.sync`/`Effect.asVoid`/`Effect.orDie`
  for small adapters.
- Handler-group construction is inconsistent inside one file: `SystemHandlers` uses
  `Effect.succeed(handlers.handle(...))` (`handlers.ts:7-11`) while `RunsHandlers`
  uses `Effect.fn(function* (handlers) {...})` (`handlers.ts:13-37`).
- Wiring: `apps/server/src/server.ts` composes `HttpRouter.serve(Layer.mergeAll(ApiRoutes,
  DocsRoute)).pipe(Layer.provide(NodeHttpServer.layer(...)), Layer.provide(RunsRepository.layer),
  Layer.provide(DbLive(...)))`; the process entry is
  `Layer.launch(ServerLive({ port })).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain)`
  (`apps/server/src/main.ts:7`).

### 1.3 Schema usage

- Contracts are plain `Schema.Struct` values with derived types via
  `Schema.Schema.Type<typeof X>`: `packages/contracts/src/graph.ts:5-54`,
  `packages/contracts/src/agent.ts:5-22`. Enumerations are declared as `as const`
  arrays plus `Schema.Literals` (`graph.ts:6-11`).
- Domain entities are `Schema.Class` with branded ids:
  `packages/domain/src/runs/run.ts` (`RunId = Schema.String.pipe(Schema.brand("RunId"))`,
  `class Run extends Schema.Class<Run>("Run")({...})`), constructed with `new Run(...)`
  and decoded with `Schema.decodeSync` in `packages/domain/src/runs/policy.ts:9`.
- DB rows get a private `Schema.Class` with snake_case fields and a manual mapper:
  `RunRow` + `toRun` + `decodeRow` using `Schema.decodeUnknownSync`
  (`packages/db/src/runs-repository.ts:6-21`).
- Server request/response schemas are declared locally in the API module, not in the
  shared kernel: `Health` and `CreateRunInput` in `apps/server/src/api.ts:5-13`.
- Schema is always Effect Schema (`AGENTS.md`: "not Zod"); no Zod anywhere.

### 1.4 Error handling

- Repositories expose `SqlError` in the error channel
  (`packages/db/src/runs-repository.ts:26-28`).
- Every HTTP handler converts errors to defects: `Effect.orDie` on create, getById,
  and list (`apps/server/src/handlers.ts:22,32,34`).
- `HttpApi` endpoints declare no `error` schema (`apps/server/src/api.ts:19-26`), so
  the API surface has no typed error channel and no documented HTTP error bodies.
- Missing runs are modelled as `Schema.NullOr(Run)` and return `null` with HTTP 200
  instead of a 404 (`api.ts:23`, `handlers.ts:24-33`).
- No domain error types exist in `packages/contracts` or `packages/domain`, and there
  is no shared error-to-HTTP mapping. The baseline contract that a coding standard
  must preserve is a single body shape `{ error, message?, code? }` with
  400/403/404/409/500 (`docs/modernization/CONTRACTS.md` §2) — unimplemented today.

### 1.5 Imports and aliases

- Cross-package imports use workspace package names `@worca-next/contracts`,
  `@worca-next/domain`, `@worca-next/db`; resolution is duplicated in three places
  that must be kept in sync (`AGENTS.md` "Imports and aliases"):
  `pnpm-workspace.yaml` + package `exports`, `tsconfig.base.json` `paths`
  (`tsconfig.base.json:27-31`), and `vitest.config.ts` `resolve.alias:8-12`.
- Intra-package relative imports carry the `.ts` extension
  (`import { RunsRepository } from "../runs-repository.ts"`,
  `packages/db/src/__tests__/runs-repository.test.ts:4-5`), enabled by
  `allowImportingTsExtensions` and required by the Node type-stripping runtime used
  in `apps/server/package.json` (`node --experimental-strip-types src/main.ts`).
- Type-only imports use a separate `import type` statement
  (`packages/domain/src/graph/validation.ts:1`), enforced by
  `typescript/consistent-type-imports` with `fixStyle: "separate-type-imports"`.
- Import order is external package -> `@worca-next/*` -> relative; enforced by
  `import/first` and `import/newline-after-import`, but not by an import-sorting rule.

### 1.6 Testing

- Vitest 5 with `@effect/vitest`. Root `vitest.config.ts` is the only runner config
  for packages/apps; it includes `packages/**/*.test.ts`, `apps/**/*.test.ts`,
  `tools/**/*.test.{js,ts}` and aliases the workspace packages.
- Effect tests use `layer(TestLayer)("name", (it) => { it.effect(...) })`
  (`packages/db/src/__tests__/runs-repository.test.ts:9`,
  `apps/server/src/__tests__/api.test.ts:15`).
- HTTP tests use `HttpApiTest.groups(Api, ["system", "runs"])` and an in-memory
  repository layer (`apps/server/src/__tests__/api.test.ts:9-13`).
- Repository tests run against in-memory PGlite via `PgliteLive()`
  (`runs-repository.test.ts:7`); the in-memory adapter is also used for HTTP tests.
- Test location is inconsistent: `packages/contracts/test/graph.test.ts` (top-level
  `test/`) vs `packages/db/src/__tests__/` vs `packages/domain/src/graph/__tests__/`.
- `package.json` declares `mutation: "stryker run"` and a Playwright dependency, but
  there is no Stryker config and no Playwright config/e2e directory in the repo, so
  `pnpm mutation` cannot run today and the UI-test tooling is aspirational.
- `tools/oxlint-plugin` has its own `vitest.config.ts` whose test file is also picked
  up by the root config — two overlapping test configurations for one package.

### 1.7 Hooks, lint, format

- `lefthook.yml`: pre-commit (parallel) runs `effect-tsgo oxlint {staged_files}` and
  `oxfmt {staged_files}` with `stage_fixed: true`; pre-push runs `pnpm typecheck` and
  `pnpm lint:effect`. `prepare: "lefthook install"` installs it.
- Per-edit feedback is `pnpm check:file <path>` (`scripts/check-file.mjs`), which runs
  `oxfmt --write` then `effect-tsgo oxlint` on the given files; `AGENTS.md` mandates
  it after every edit because the harness has no native post-edit hook.
- `.oxlintrc.json`:
  - extends the Effect preset by filesystem path:
    `"./node_modules/@effect/tsgo/oxlint-presets/recommended.json"`;
  - plugins `typescript`, `oxc`, `import`, `unicorn`, `promise` + JS plugin
    `./tools/oxlint-plugin/src/index.js`;
  - categories: `correctness`/`suspicious`/`perf` = `error`, `pedantic` = `warn`;
  - size rules mixed: `max-lines` warn(300), `max-lines-per-function` error(80),
    `complexity` warn(10), `max-statements` warn(15), `max-depth` error(3),
    `max-nested-callbacks` error(3), `max-params` error(3);
  - house rule `worca/padding-around-multiline-statements` = **warn**;
  - overrides for tests and for `tools/oxlint-plugin`.
- Effective config through the wrapper (measured with
  `effect-tsgo oxlint --print-config apps/server/src/api.ts`): **409 rules — 219
  `deny`, 190 `warn`**; the `effecttsgo` plugin is merged in correctly and adds the
  Effect diagnostics as warnings.
- Important tooling constraint discovered: the config cannot be parsed by vanilla
  `oxlint` (`Failed to parse config ... Unknown plugin: 'effecttsgo'`). Every lint
  invocation must go through `effect-tsgo oxlint`; `lefthook.yml`, `package.json`,
  `scripts/check-file.mjs`, and CI all do.
- `.oxfmtrc.json`: `printWidth: 100`, `semi: false`, `trailingComma: "all"`;
  ignores Markdown, HTML and `pnpm-lock.yaml`.
- `tools/oxlint-plugin` is a port of bankai's rule (same source, namespace changed to
  `worca` in `tools/oxlint-plugin/src/index.js`), with `RuleTester`-style tests in
  `tools/oxlint-plugin/src/__tests__/padding-around-multiline-statements.test.js`.

### 1.8 TypeScript settings

- `tsconfig.base.json`: `target`/`lib` ES2023, `module` ESNext,
  `moduleResolution` Bundler, `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`,
  `verbatimModuleSyntax`, `isolatedModules`, `skipLibCheck`, `noEmit`,
  `allowImportingTsExtensions`, `types: ["node"]`, Effect language-service plugin
  with `unstableApiUsage: "off"` and `schemaClassMissingBrand: "off"`, and the three
  `paths` aliases.
- One root `tsconfig.json` (`include: packages/**/*.ts, apps/**/*.ts`; excludes
  `node_modules`, `dist`, `.tools`, `.sych-data`). There are no per-package
  `tsconfig.json` files, and `tools/**` is not typechecked at all.
- Scripts: `typecheck` = `effect-tsgo tsc -p tsconfig.json`, `typecheck:vanilla` =
  `tsc -p tsconfig.json`, `lint`/`lint:fix` = `effect-tsgo oxlint [--fix] .`,
  `lint:effect` = `effect-tsgo diagnostics --project tsconfig.json --strict`.
- Runtime version is stated three different ways: README "Node 24 LTS",
  `package.json` `engines.node: ">=22.19.0"`, CI hardcodes `node-version: 24`, and
  there is no `.nvmrc` in `worca-next`.

---

## 2. Bankai conventions worth adopting

### 2.1 Module layout (`apps/server/src/modules/**`)

- One folder per bounded context, one file per role:
  `apps/server/src/modules/{issue,status,workspace,sync}/` each containing
  `<entity>.ts` (Schema/Model), `<entity>-repository.ts` (service + `Live` layer),
  `__tests__/`, plus for the API-facing context `sync-api.ts` (HttpApiGroup),
  `sync-handlers.ts` (HttpApiBuilder.group), and `wire.ts` (domain -> wire mapping).
- Infrastructure is separate: `apps/server/src/infra/db/Database.ts`.
- A single aggregator `apps/server/src/api.ts` composes the groups
  (`class Api extends HttpApi.make("bankai").add(SyncApiGroup) {}`), and one
  composition root `apps/server/src/index.ts` builds `Repositories`, `SyncLive`,
  `ApiRoutes`, `Server`.
- Migrations live outside `src` (`apps/server/migrations/0001_initial.ts`,
  `0002_default_statuses.ts`) and are imported as values by
  `infra/db/Database.ts`.
- This is exactly the layout ADR-0001 says worca-next should mirror; worca-next has
  not adopted it (see §3.2).

### 2.2 The `make` service pattern (`~/coding/bankai/docs/agents/effect-conventions.md`)

- Constructor is a separate unexported `const make = Effect.gen(function* () { ... })`;
  the service derives its shape from it:
  `class IssueRepository extends Context.Service<IssueRepository, Effect.Success<typeof make>>()("IssueRepository") {}`
  followed by `export const IssueRepositoryLive = Layer.effect(IssueRepository, make)`
  (`apps/server/src/modules/issue/issue-repository.ts:43-48`).
- The doc explains the three reasons (shape derived from `typeof`, runnable in tests,
  several layers per constructor) and records a naming table (`make`, `makeEffect`,
  `makeUnsafe`, `makeWith`, `layer`/`layerXxx`).
- The same doc records that v3 idioms (`Effect.Service`, `Context.Tag`, `unsafeMake`,
  `@effect/sql`/`@effect/platform` packages) no longer exist in v4 — directly relevant
  because worca-next is already on Effect 4.1.2 and has no such reference doc.

### 2.3 Data layer: `Model.Class` + `SqlSchema` + name transforms

- Entities are declared once as `Model.Class` with generated columns:
  `id: Model.UuidV7Insert(IssueId)`, `createdAt: Model.DateTimeInsertFromDate`,
  `updatedAt: Model.DateTimeUpdateFromDate`
  (`apps/server/src/modules/issue/issue.ts:5-14`).
- Repositories use `SqlSchema.findOne/findOneOption/findAll/void` with
  `Request`/`Result` schemas instead of hand-written row schemas and mappers
  (`issue-repository.ts:9-38`).
- `PgliteClient.layer({ transformQueryNames: String.camelToSnake,
  transformResultNames: String.snakeToCamel })` removes the need for snake_case row
  types (`apps/server/src/infra/db/Database.ts:29-36`).
- SQL appears only in repositories; API descriptions import models only
  (`docs/agents/effect-conventions.md` "Dependency direction").
- Bankai also documents the layer-composition subtlety that worca-next will hit
  (`Layer.provideMerge` vs `Layer.provide` so the migrator and the app share one
  `SqlClient`) in `Database.ts` comments.

### 2.4 Turbo task graph

- `~/coding/bankai/turbo.json`: tasks `typecheck` (`dependsOn: ["^typecheck"]`),
  `lint:effect`, `test` (`dependsOn: ["^typecheck"]`), `build`
  (`dependsOn: ["^build"]`, `outputs: ["dist/**"]`), `dev` (persistent, no cache),
  each with `inputs`.
- Root `package.json` scripts delegate: `build`/`dev`/`typecheck`/`test` =
  `turbo run <task>`, `lint` = `oxlint && turbo run lint:effect`.
- Each package owns its scripts so turbo can schedule and cache them, e.g.
  `apps/server/package.json` (`typecheck`, `lint:effect`, `test`),
  `apps/web/package.json` (`build`, `bundle:check`), `packages/sync-protocol/package.json`
  (`typecheck`, `lint:effect`, `test`).
- Per-package `tsconfig.json` and `vitest.config.ts` exist (`apps/server/tsconfig.json`,
  `apps/server/vitest.config.ts`, `packages/sync-protocol/tsconfig.json`), which is
  what makes per-task caching and per-package `tsc --noEmit` meaningful.
- CI runs the same graph: `pnpm turbo run typecheck`, `pnpm turbo run lint:effect`,
  `pnpm turbo run test` (`~/coding/bankai/.github/workflows/ci.yml`).

### 2.5 Lint rule sets (strict, no warnings)

- `~/coding/bankai/.oxlintrc.json`: `pedantic` = **error** (worca-next: warn),
  house rule = **error** (worca-next: warn), and every size limit is `error`
  (`max-lines` 300, `max-lines-per-function` 40, `complexity` 10, `max-statements`
  15, `max-depth` 3, `max-nested-callbacks` 3, `max-params` 3,
  `import/max-dependencies` 15, `unicorn/max-nested-calls` 3).
- Effective config: **304 rules — 300 `deny`, 4 `allow`, 0 `warn`** (measured with
  `oxlint --print-config` in bankai). `pnpm exec oxlint` exits 0 with no warnings.
- Scope-specific overrides worth copying:
  - `apps/web/**` gets the `react` + `jsx-a11y` plugins, React Compiler rules,
    `import/no-relative-parent-imports`, `no-restricted-types` banning `React.FC`
    and friends, and `no-restricted-imports` that allows only `import type` from
    `@bankai/sync-protocol` (ADR-0002/0004/0005);
  - `**/*.tsx` turns off `max-lines-per-function` (JSX is markup, not work — ADR-0006);
  - tests turn off `max-lines`, `max-lines-per-function`, `max-nested-callbacks`,
    `max-statements`;
  - `scripts/**` and `*.config.*` turn off `no-console`;
  - `no-inline-comments` and `no-warning-comments` explicitly `off`.
- ADR-0006 records the measured thresholds (violations per file across three mature
  codebases) and the ratchet policy: lower the number, never raise it; a documented
  `oxlint-disable-next-line` with reason is the escape hatch, and
  `unicorn/no-abusive-eslint-disable` prevents blanket disables.

### 2.6 The custom oxlint rule

- Same implementation as worca-next's (`tools/oxlint-plugin/src/padding-around-multiline-statements.js`),
  loaded through `jsPlugins` (`~/coding/bankai/.oxlintrc.json:4`).
- Differences that matter: severity **error**, and ADR-0007 records why the rule
  exists (oxfmt cannot insert blank lines; upstream oxc#22053/#19821 open), why the
  multiline heuristic was chosen over `padding-line-between-statements`, the three
  exclusions (imports/exports, comment gaps, existing larger gaps), the measured
  runtime cost, and the exit condition (delete the rule when oxfmt supports it).
- The rule is tested with `RuleTester` under `tools/oxlint-plugin/src/__tests__/`,
  which is the only thing that catches an oxlint upgrade breaking the alpha JS-plugin
  API.

### 2.7 pnpm catalog and workspace

- `~/coding/bankai/pnpm-workspace.yaml`: `apps/*`, `packages/*`, `tools/*` plus a
  `catalog` holding the single-versioned Effect stack
  (`effect`, `@effect/platform-node`, `@effect/sql-pg`, `@effect/sql-pglite`,
  `@effect/vitest`), referenced as `"catalog:"` in every package.
- Tooling is pinned at the root (`oxfmt` exact `0.64.0` per ADR-0004; `turbo`,
  `lefthook`, `typescript` as carets), and `oxfmt` is deliberately exact-pinned
  because a minor could reformat the whole repo.

### 2.8 Protocol values/types split and bundle guard

- `packages/sync-protocol` has three entry points: `protocol.ts` (runtime Schema
  values, server only), `types.ts` (type-only re-exports for the client),
  `version.ts` (`PROTOCOL_VERSION`), exposed as `"."`, `"./types"`, `"./version"`
  (`packages/sync-protocol/package.json:6-10`).
- The client imports `import type { Snapshot } from "@bankai/sync-protocol/types"`
  (`apps/web/src/api/bootstrap.ts:1`); the lint rule
  `no-restricted-imports` with `allowTypeImports: true` forbids the value import from
  `apps/web`, and `apps/web/scripts/bundle-budget.mjs` fails the build if any
  `node_modules/effect/` module reaches the bundle (ADR-0002/0004).
- worca-next's `packages/contracts` exposes only one entry point with values
  (`packages/contracts/src/index.ts`), so the first `apps/web` value-import would
  silently pull the Effect runtime into the browser bundle. This is the single most
  expensive convention to retrofit later.

### 2.9 Documentation set and agent hooks

- `~/coding/bankai/docs/agents/coding-standards.md`: separates "already enforced —
  do not report in review" (a table mapping each concern to the rule/script that
  enforces it) from judgement calls (component shape), and states the
  composition-over-threshold rule for size warnings.
- `docs/agents/effect-conventions.md`: naming table, `make` pattern, class-declaration
  idiom, v3-to-v4 mapping, dependency direction, and the error-channel policy
  ("declare the error and map it to a status, or `orDie` when the client can do
  nothing with it; prefer a shared mapping function that logs the cause").
- `docs/agents/domain.md` + root `CONTEXT.md`: glossary with explicit `_Avoid_:`
  synonyms and the ADR layout/conflict rules.
- ADRs use YAML frontmatter (`status: accepted`) and record measurements, alternatives
  and consequences (`docs/adr/0004-oxlint-over-biome.md`, `0006`, `0007`).
- `.claude/hooks/lint-edited-file.mjs` (PostToolUse) and `lint-worktree.mjs` (Stop)
  give per-edit lint/format feedback; `CLAUDE.md` says the hooks are a fast loop, not
  the enforcement boundary (lefthook + CI are).
- CI: `oxlint`, `oxfmt --check .`, `turbo run typecheck`, `turbo run lint:effect`,
  `turbo run test`, `pnpm --filter @bankai/web bundle:check`, with
  `node-version-file: .nvmrc`.

---

## 3. Gaps and inconsistencies in worca-next

### 3.1 Lint severities: a ratchet that is not ratcheting

- 190 of 409 effective rules are `warn`; `effect-tsgo oxlint .` reports **89 warnings
  and exits 0**. `pnpm lint` therefore cannot fail on any of them.
- The house rule is `warn` (`.oxlintrc.json:13`) although the same rule is `error` in
  the reference repo; the repo's own code already violates it 12 times (e.g.
  `packages/db/src/migrations.ts:12`, `apps/server/src/handlers.ts:18`,
  `packages/domain/src/graph/validation.ts:91,155,239,269`, `scripts/check-file.mjs:17,20,24,27`).
  Since `check:file` does not pass `--fix` for lint, the warnings survive.
- `max-lines` (300), `complexity` (10), `max-statements` (15) are `warn` while
  `max-lines-per-function` (80) is `error` — an arbitrary split that ADR-0001 explains
  as a temporary ratchet but that has no per-module plan or tracking. The repo already
  trips it: `packages/domain/src/graph/validation.ts:301` (`validateGraph`, 23
  statements).
- The Effect preset's `unstable-api-usage` is a warning while the same diagnostic is
  explicitly switched `off` for `@effect/language-service`
  (`tsconfig.base.json:20-25`): the two tools disagree about whether unstable API use
  matters, and neither blocks.
- `STATUS.md` claims "0 lint errors" — true, but only because the interesting rules
  are warnings; the statement hides 89 findings.

### 3.2 Boundaries are declared but not enforced

- ADR-0001 says layer import bans live in `.oxlintrc.json`. There are none: the config
  has `import/no-cycle` but no `no-restricted-imports`/`import/no-restricted-paths`
  and no rule expressing `api -> application -> domain` or "domain must not import db".
  Nothing stops `packages/domain` from importing `@worca-next/db`.
- The promised layer directories (`domain/ application/ infrastructure/ api/`) do not
  exist in `packages/domain/src`, and `apps/server` has no `modules/` split, so a
  reviewer cannot "reject a layering breach by path alone" as the ADR's Consequences
  claim.
- No package-level `tsconfig`/`exports` boundary: `packages/contracts`,
  `packages/domain`, `packages/db` all export `./src/index.ts` as `main`/`types`, so
  deep imports (`@worca-next/domain/src/...`) are not blocked and internal files are
  reachable. Bankai's `exports` map at least declares subpaths explicitly.
- `tools/oxlint-plugin` sits outside the workspace typecheck (`tsconfig.json` includes
  only `packages/**` and `apps/**`), so the plugin source is linted (with type-aware
  warnings) but never typechecked.

### 3.3 No build orchestration; root scripts are single-shot

- No `turbo.json`, no `turbo` dependency. Root scripts run once over the whole repo:
  `lint`/`format`/`test`/`typecheck` are not package-scoped and cannot be cached.
- No package has `typecheck`/`test`/`lint` scripts (only `apps/server` has `dev`/
  `start` and `tools/oxlint-plugin` has `test`), so `turbo run` would have nothing to
  schedule. There are no per-package `tsconfig.json` or `vitest.config.ts` files
  (except the plugin's), so per-package `tsc --noEmit` is not even expressible.
- `"build": "pnpm -r --if-present build"` is a no-op: no package defines `build`.
  CI's "Build" step is therefore always green and proves nothing.
- CI's lockfile-detection conditional (`.github/workflows/ci.yml:22-26,53-55`) is dead
  weight now that `pnpm-lock.yaml` is committed: every real step is guarded by a
  condition that is always true, and the fallback step emits a Russian notice about
  P1.

### 3.4 Contract and error-model gaps

- The shared kernel does not contain the API contract: `CreateRunInput` and `Health`
  are declared in `apps/server/src/api.ts:5-13`, not in `packages/contracts`, although
  ADR-0001 defines `packages/contracts` as the shared kernel for API types and errors.
- No error contract at all: no error schemas on endpoints, no domain error types, no
  HTTP status mapping, and `Effect.orDie` in every handler
  (`apps/server/src/handlers.ts:22,32,34`). The baseline `{ error, message?, code? }`
  shape and 400/403/404/409/500 mapping from `docs/modernization/CONTRACTS.md` §2 are
  not represented anywhere.
- Missing resource returns `null` with 200 (`api.ts:21-24`, `handlers.ts:24-33`) instead
  of 404 — a wire-contract divergence that parity work will have to undo.
- Duplicated contract constants: `NODE_ID_RE`/`WIRE_ID_RE`/`PORT_ID_RE`/`LIMITS` are
  exported from `packages/contracts/src/graph.ts:56-64` but re-declared locally in
  `packages/domain/src/graph/validation.ts:36-38` (`NODE_ID_RE`, `KINDS`, `KEYED`,
  `DEFAULT_LIMITS`), with a different regex flag (`/u` in the domain copy) and no
  shared source. `KEYED_KINDS` and `LIMITS` in contracts are unused by the validator.
- Possible contract drift: `LIMITS.maxCycles = 20` (`graph.ts:63`) vs baseline
  `DEFAULT_MAX_CYCLES = 3` (`CONTRACTS.md` §4), and `AgentMetaSchema` models only a
  subset of the 29 baseline meta keys (`packages/contracts/src/agent.ts:5-20`).
- Schema style is not decided: plain `Struct` + derived type in contracts, `Schema.Class`
  in domain and db, `Model.Class` nowhere. Decode helpers are mixed
  (`Schema.decodeSync` in `policy.ts:9`, `Schema.decodeUnknownSync` in
  `runs-repository.ts:21`).
- Data-model drift against the baseline contract: `CONTRACTS.md` §3 says times become
  `TIMESTAMPTZ` and enum strings become `TEXT + CHECK`, but
  `packages/db/src/migrations.ts:12-19` creates `created_at TEXT` with no `CHECK` on
  `status`.

### 3.5 Documentation drift

- README layout lists `packages/core` (`README.md:25`) while ADR-0001 and the actual
  tree use `packages/domain`. README and ADR also list `apps/cli`, `apps/web`,
  `packages/engines`, `packages/parity`, none of which exist.
- README status says "P0 complete ..., P1 next" (`README.md:6`) while
  `docs/modernization/STATUS.md` records P1 and P2 as done (walking skeleton, 28
  tests).
- ADR-0001's enforcement section says `max-lines`, `max-lines-per-function`,
  `complexity`, `max-params` are `warn` today; the actual config has
  `max-lines-per-function` and `max-params` as `error` (`.oxlintrc.json:56-75`).
- `docs/review/REVIEW_INFRA.md` says CI runs "typecheck (tsc 7)" although the script
  is `effect-tsgo tsc`; it also names `.psych-data/` (typo) where `.gitignore` has
  `.sych-data/`, and describes the lockfile-conditional CI that is now stale.
- Node version is stated as "Node 24 LTS" (README) and `>=22.19.0`
  (`package.json` engines) with no `.nvmrc`; CI hardcodes 24. Bankai uses
  `node-version-file: .nvmrc` and `engines.node: ">=24"`.
- There is no `CONTEXT.md` glossary, no `docs/agents/effect-conventions.md`, and no
  coding-standards document; conventions live only in `AGENTS.md` prose, ADR-0001 and
  commit messages. The modernization docs are in Russian while code docs are in
  English — a language rule is needed.

### 3.6 CI gaps

- CI never runs `pnpm lint:effect` (Effect strict diagnostics) even though pre-push
  does: `.github/workflows/ci.yml` runs typecheck, lint, format, test, build only.
- CI runs `pnpm lint` = warnings tolerated (exit 0), so lint cannot gate anything that
  is a warning.
- The Sych workflow is advisory (`continue-on-error: true`) with `--models fake`,
  which by design reports `UNKNOWN` obligations; `REVIEW_INFRA.md` acknowledges this,
  but there is no gate that turns findings into required checks before 1.0.
- CI builds from source for Sych (Rust 1.94.1, cargo cache) on every PR — slow and
  unrelated to the code under test; acceptable as a documented risk, but it should be
  stated in the standard.

### 3.7 Runtime/configuration conventions

- Configuration is read from `process.env` inside layer factories and entry points:
  `DbLive` reads `DATABASE_URL` (`packages/db/src/client.ts:20`), `main.ts` reads
  `PORT` and casts with `Number()` (`apps/server/src/main.ts:5`) — no validation, no
  `Effect.Config`, no single env contract. A `PORT=abc` produces `NaN` at runtime.
- `Layer` factories are impure functions whose behavior depends on ambient env; tests
  must know to pass `pgliteDataDir`. Bankai keeps composition roots explicit
  (`index.ts` hardcodes port 3000, `Database.ts` takes config through layers), which is
  at least predictable; the standard should decide between explicit options and
  `Effect.Config`.
- `apps/server/src/main.ts` provides `NodeServices.layer` manually while bankai relies
  on `NodeRuntime.runMain`; both work, but the standard should pick one entry-point
  shape.

### 3.8 Test and tooling hygiene

- Test locations differ (`packages/contracts/test/` vs `src/**/__tests__/`), and the
  root `vitest.config.ts` include list is the only thing that makes both work.
- The test override in `.oxlintrc.json:122-131` disables `max-lines-per-function`,
  `max-statements`, `unicorn/consistent-function-scoping` and the house rule, but not
  `max-nested-callbacks` or `max-lines`; bankai disables the former too. Nested
  `describe` blocks beyond depth 3 would error in worca-next test code.
- `tools/oxlint-plugin/package.json` uses caret ranges (`^1.92.0`, `^5.1.0`) while
  `AGENTS.md` says "Pinned versions only; no floating `latest`" — carets are not pins,
  and the plugin API is alpha (ADR-0007 in bankai), so this is the worst place for a
  floating range.
- `mutation` script without a Stryker config and the Playwright dependency without a
  config/e2e tree are dead scripts/dependencies that a standard should either wire up
  or remove.
- `scripts/check-file.mjs` accepts `.md`/`.css` in its filter but oxfmt ignores
  Markdown; harmless, but the script and the formatter disagree about scope.
- Plain `oxlint` cannot parse the config (Effect plugin is registered only by the
  `effect-tsgo` wrapper). Any new tool (editor integration, IDE plugin, third-party
  CI action) that calls `oxlint` directly will fail or silently lint with a partial
  config. This must be documented as "always invoke lint through `effect-tsgo oxlint`".

### 3.9 Housekeeping

- `docs/review/REVIEW_INFRA.md` and `.gitignore` disagree on the Sych store directory
  name (`.psych-data/` vs `.sych-data/`), and `.sych-data/` is currently present in the
  working tree (gitignored, so harmless).
- `package.json` has both `typecheck` (`effect-tsgo tsc`) and `typecheck:vanilla`
  (`tsc`), but nothing uses the vanilla variant; decide whether it is a supported
  escape hatch or remove it.
- `README.md` claims React 19.3.1 / Vite 8.3.6 / shadcn-ui, but no web app exists and
  no such dependencies are pinned anywhere yet.

---

## 4. Decisions a coding standard must fix

1. **Warning policy.** Decide whether `warn` may exist at all. If yes, publish the
   closed list of allowed-warning rules (the Effect `unstable-api-usage` family) and
   make everything else `error`; if no, fail lint on warnings. Convert the house rule
   and the size rules to `error` and fix the 12 existing violations, or record a
   dated ratchet plan per module.
2. **Layering and its enforcement.** Fix the actual layout (does a context live in
   `packages/domain/src/<context>/` with `domain|application|infrastructure|api`
   subfolders, or in `apps/server/src/modules/<context>/` like bankai?), then add the
   matching `no-restricted-imports`/`import/no-restricted-paths` rules and package
   `exports` so `domain -> db`/`domain -> http` are impossible, not just discouraged.
3. **Contract ownership.** Decide what belongs in `packages/contracts` (request/response
   schemas, error types, ids, wire formats, shared constants) vs `packages/domain`
   (entities, invariants) vs `apps/server` (adapters). Move `CreateRunInput`/`Health`
   into the kernel and make the kernel the single source for graph regexes/kinds/limits.
4. **Effect service pattern.** Adopt or reject bankai's `make` +
   `Context.Service<Self, Effect.Success<typeof make>>` + `Layer.effect` +
   `layerXxx` naming; pick one handler-group construction (`Effect.fn(function* ...)`)
   and ban the other; decide where layers live (static member vs exported `Live`).
5. **Error model.** Define domain error classes, declare `error` schemas on every
   endpoint, define the shared error-to-HTTP mapping (404 for missing resources, the
   `{ error, message?, code? }` body, 400/403/404/409/500), and restrict `Effect.orDie`
   to mapped defects with logging. This is a hard baseline contract, not a style choice.
6. **Schema conventions.** Choose `Schema.Struct` vs `Schema.Class`/`Model.Class` per
   layer, one branded-id pattern, one decode helper per boundary (decode at the edge,
   never `decodeSync` deep in domain logic), one row-mapping approach (hand-written
   snake_case schemas or `transformQueryNames`/`transformResultNames`), and one
   DateTime representation end-to-end (`DateTimeUtc` vs `DateTimeUtcFromString` vs
   `TIMESTAMPTZ`).
7. **Data layer and migrations.** Decide `Model.Class` + `SqlSchema` vs raw `sql` +
   manual mapping, the migration file format (inline record vs `apps/server/migrations`),
   and baseline type rules (`TIMESTAMPTZ`, `TEXT + CHECK` for enums) so the new schema
   is contract-compatible from day one.
8. **Build orchestration.** Add turbo (or another task runner) with per-package
   scripts and `tsconfig`/`vitest` configs, and make `build` real; alternatively
   explicitly decide "no turbo, root-only checks" and delete the no-op `build` script
   and the CI Build step. Whatever is chosen must be what CI runs.
9. **Imports and aliases.** Pick one resolution mechanism to replace the current
   three-way sync (package `exports` + `tsconfig` paths + Vitest alias), fix the
   extension policy (`.ts` because Node strips types) and alias naming, and prepare
   the contract package split (`/types` subpath + `import type` rule) before
   `apps/web` exists so the Effect runtime cannot leak into the client bundle.
10. **Lint invocation and tooling pins.** Mandate `effect-tsgo oxlint` as the only
    lint entry point (vanilla `oxlint` cannot parse the config), pin every
    `@oxlint/plugins`/`oxlint`/`vitest` version exactly in
    `tools/oxlint-plugin/package.json`, and decide whether `tools/**` is typechecked
    or explicitly excluded.
11. **Testing conventions.** One test location (`src/**/__tests__/*.test.ts`), one
    naming scheme, test-only lint overrides matched to the reference, and a decision
    on Stryker/Playwright: wire configs and a real CI target, or remove the script and
    dependency until needed.
12. **CI as the enforcement boundary.** Add `pnpm lint:effect` to CI, remove the
    stale lockfile conditional, pin Node via `.nvmrc` (and align README/engines/CI),
    fail on warnings per decision 1, and state what is required vs advisory (Sych
    stays advisory until a real-model profile and budget exist).
13. **Runtime configuration.** Replace `process.env` reads in layer factories with
    `Effect.Config` (or explicitly documented composition-root options), validate
    `PORT`/`DATABASE_URL`, and document the env contract in one place.
14. **Docs governance.** Fix the drift (README `packages/core` vs `packages/domain`,
    README phase vs STATUS phase, ADR warn/error list, REVIEW_INFRA typos), adopt a
    `CONTEXT.md` glossary and an `effect-conventions` reference, separate
    "machine-enforced" from "review judgement" in the coding-standard document, and
    choose a documentation language policy.
15. **ADR process.** Standardize ADR frontmatter (`status: accepted`), numbering,
    and the requirement that an ADR's "Enforcement" section name the exact file/rule
    that implements it (ADR-0001 currently claims enforcement that does not exist).
16. **Agent workflow.** Decide whether worca-next adopts checked-in editor hooks
    (bankai's `.claude/hooks/`), keeps `pnpm check:file` + `AGENTS.md`, or both; the
    standard must name the single command an agent runs after an edit and the single
    command it runs before a push, and both must match `lefthook.yml` and CI.
