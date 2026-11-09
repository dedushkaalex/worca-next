# Research: `NextTickIT/billing-service` conventions (Effect TS)

Read-only research of <https://github.com/NextTickIT/billing-service> at commit
`bebb19f` ("feat(charge): payment_refunded — a WayForPay refund of a settled order
becomes one CRM event per order (#8)"), cloned shallow to
`.tools/research/billing-service/` (gitignored). No files in the studied repo were
executed, installed, or modified.

Purpose: extract concrete, citable conventions for **worca-next**. Every claim below
is tied to a path in the checkout; snippets are verbatim excerpts, trimmed only where
marked `…`. Anything the repo does *not* do is called out explicitly, because a
negative finding is as load-bearing as a positive one.

Stack fingerprint of the studied repo (for calibration): npm workspaces + Turborepo,
TypeScript 6.0.3, ESLint 10 flat config, Prettier 3, Vitest 3.2 + `@effect/vitest`
0.29, **Effect 3.21.4**, `@effect/platform` 0.96, `@effect/sql` 0.51 +
`@effect/sql-pg` 0.52, Fastify 5.10 + `@fastify/autoload`, Vue 3 frontend.
worca-next is on **Effect 4.1.2**, TS 7, Vitest 5, oxlint/oxfmt — so this report
separates *patterns* (portable) from *API spellings and tooling* (must be translated);
see §8.

---

## 1. Repository layout

Three npm packages under `packages/*` (`package.json` `workspaces`), plus a numbered
`docs/` corpus (35 files, `docs/00-tz.md` … `docs/34-payment-refunded.md`) that is
treated as the project's memory and is committed, not ephemeral.

| Package | npm name | Role | Dependencies |
| --- | --- | --- | --- |
| `packages/shared` | `@billing-service/shared` | Single source of truth for **data**: Effect Schemas (types derived from them), numeric enums, constants, computed create-shapes. No logic. | `effect` only |
| `packages/backend` | `@billing-service/backend` | Fastify 5 + autoload + Effect: HTTP server, worker process, infra, modules, migrations. | `effect`, `@effect/*`, `fastify`, `argon2` |
| `packages/frontend` | `@billing-service/frontend` | Vue 3 SPA + Cloudflare Pages Functions BFF. **No Effect at all** (verified: 0 `from 'effect'` imports under `packages/frontend/src`). | `vue`, `pinia`, `vue-router`, `vue-i18n` |

Backend internals (`packages/backend/src`):

```text
app.ts            Fastify construction: content-type parsers, autoload of plugins then modules
main.ts           HTTP entrypoint: migrations → optional in-process worker → listen
worker.ts         Worker entrypoint: queue dispatch loop (or one-shot operator command)
worker-boot.ts    Worker boot factored out so it can run in either process
runtime.ts        THE composition root: makeAppLayer/makeAppRuntime, makeWorkerLayer/makeWorkerRuntime
config.ts         Env → typed config records (456 lines; see §4.7)
types.ts          Fastify module augmentation (`appConfig`, `runtime`, `rawBody`)
db-migrate.ts     `db:migrate` entrypoint, same `runMigrations` as startup
infra/            db (connection, columns, rows, pg-errors, idempotency), http (route DSL,
                  errors, reply, bearer, bff-secret, idempotency-key, raw-body, retry),
                  queue (service, store, dispatcher, policy), hasher, rate-limiter,
                  sinks, task-registry, migrator
plugins/          system Fastify plugins: config, logger, runtime, error-handler
modules/          13 modules: auth, billing, charge, checkout, contacts, health, identity,
                  outbox, payment, quarantine, sinks, wayforpay, whitepay
migrations/       typed migration modules 0001_… 0010_… (`export default Effect…`)
```

Module shape is consistent and documented in `docs/10-project-setup-spec.md` (D5) and
`docs/16-conventions.md` (§13):

```text
modules/{name}/
  routes.ts      autoloaded transport entrypoint (Fastify plugin, transport only)
  domain.ts      domain functions + Effect services (functions, not classes)
  data-access.ts persistence contract (and, in newer modules, the `makeXRepo(sql)` factory)
  contracts.ts   OPTIONAL: shapes that must NOT be public (secrets, queue payloads)
  {name}.plugin.ts OPTIONAL: queue-handler registration
  test/          *.test.ts (hermetic) and *.e2e.ts (scenario tier)
```

Observed deviations from that skeleton are deliberate and documented: `billing/` has
`scheduler.ts` + `events.ts`, `payment/` has `matcher.ts`, `period.ts`, `retry.ts`,
`cancel.ts`, `wayforpay/` has 12 provider-part files (`client.ts`, `signature.ts`,
`callback.ts`, `purchase.ts`, `poller.ts`, `contracts.ts`, `mapping.ts`, `errors.ts`,
…). The rule (`docs/16` §13) is: add a file for a genuinely distinct concern, not for a
single function — and `domain.ts` is the default home for domain logic.

Notably absent: `apps/`, shared `ui/`, `contracts/` package, CI directory, changelog.

---

## 2. TypeScript settings worth copying

One base config, extended by every package; build settings live in a second
`tsconfig.build.json` per package. Root `tsconfig.json` is a solution file only.

`tsconfig.base.json` (verbatim, minus `$schema`):

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "useUnknownInCatchVariables": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "forceConsistentCasingInFileNames": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  }
}
```

Worth copying, with the consequences the codebase actually absorbs (documented in
`CLAUDE.md` §4 and `docs/11-project-setup-plan.md`):

- **`exactOptionalPropertyTypes`** — forces deriving types from schemas
  (`Schema.Schema.Type<typeof X>`); a hand-written `{ f?: T }` is not assignable from
  a decoded `{ f?: T | undefined }`. This is the single biggest driver of the
  "schemas are the source of truth" rule.
- **`noUncheckedIndexedAccess`** — every index access is `T | undefined`; the code
  routinely guards or destructures (`const [row] = rows; if (row === undefined) …`).
- **`noPropertyAccessFromIndexSignature`** — forces `process.env['DB_HOST']` bracket
  access everywhere in `config.ts`; a useful tripwire in the config layer.
- **`useUnknownInCatchVariables`** — pairs with the "catch only what you can name"
  rule (`CLAUDE.md` §3.14): identify the expected error by class/`_tag` and rethrow.
- **`verbatimModuleSyntax`** — `import type` for type-only imports throughout (e.g.
  `import type { AppConfig } from '@/config.js'`).
- **`isolatedModules`** — regular numeric `enum` is fine; only `const enum` is not
  (`docs/11` R5). The repo uses regular numeric enums for at-rest values.
- **No `baseUrl`** — deliberate: TS 6.0 deprecates it, TS 7 removes it; `paths` alone
  is enough (`docs/11`, "Toolchain version pins" and R6). This is directly relevant to
  us: `worca-next/tsconfig.base.json` already omits `baseUrl`, so don't add one.

Per-package typecheck config (e.g. `packages/backend/tsconfig.json`):

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "paths": { "@/*": ["./src/*"] },
    "types": ["node"]
  },
  "include": ["src", "test"]
}
```

Per-package build config (`tsconfig.build.json`) adds `composite: true`,
`declaration`, `declarationMap`, `sourceMap`, `outDir: dist`, `rootDir: src`,
`tsBuildInfoFile: dist/.tsbuildinfo`, `references` to dependency packages, and
`exclude: ["src/**/*.test.ts", "src/**/test/**"]` — **test files never ship**.

`turbo.json` orders tasks: `build`/`typecheck`/`test` all `dependsOn: ["^build"]`, so
`shared/dist` exists before backend compiles or tests. Root `vitest.config.ts` comments
this explicitly.

**Portable lesson**: strict flags are not aspirational; each one has a named code
consequence written down. Copy the flag *with* its consequence, not the flag alone.

**Non-portable**: `module: NodeNext` + emitted `dist` + `tsc-alias` rewriting `@/` and
adding `.js` extensions is a consequence of this repo's build model. worca-next is
no-emit, `Bundler` resolution, explicit `.ts` extensions (`allowImportingTsExtensions`)
— keep ours; see §8.

---

## 3. Lint & format: what is enforced, and what is only convention

One root flat config; per-package `lint` scripts just point ESLint at `src`/`test`.

`eslint.config.js` (verbatim, comments removed):

```js
export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/*.config.js', '**/*.config.ts',
              '**/.turbo/**', '**/.omc/**', '**/.claude/**', 'coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Decomposed, low-complexity code — starting thresholds (tunable).
      complexity: ['error', 10],
      'max-depth': ['error', 3],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      'max-params': ['error', 4],
      'max-nested-callbacks': ['error', 3],
      'max-statements': ['error', 15],
    },
  },
  prettier,
);
```

What this actually enforces in practice:

- **Types-aware linting**: `projectService: true` means `strictTypeChecked` rules
  (no floating promises, no unsafe `any` flows, consistent `await`) run with type
  information. This is the gate that catches Effect misuse that plain ESLint misses.
- **Decomposition budgets**, and they bind: 60-line functions, 4 parameters,
  3 nesting levels, 10 branches, 15 statements. `CLAUDE.md` §4 tells contributors how
  to comply ("extract named helpers, pass a single options object past four params,
  hoist nested callbacks"). The codebase has "options object" helpers
  (`DispatcherOptions`, `SinksLiveConfig`, `AppConfig`) precisely because of this.
- **No import-order rule.** There is no `import/order` or sort plugin and Prettier does
  not sort imports, yet every file uses the same grouping: `node:*` builtins, blank
  line, external packages (including `@billing-service/shared`), blank line, `@/…`
  internal. Ordering is an *unwritten convention* — worth making explicit in our
  standards or automating with oxlint's `import` rules (which we already enable).
- **Formatting** (`prettier.config.js`): `printWidth: 80`, `singleQuote: true`,
  `trailingComma: 'all'`, `tabWidth: 2`, `semi: true`. `.prettierignore` excludes
  `docs` — prose is wrapped by hand, not by Prettier.
- **`lint` is a real gate**: `"lint": "eslint . && prettier --check ."` at the root,
  and `CLAUDE.md` says "both are hard gates — run before claiming done". The plan
  (`docs/11`) even verifies that a deliberate `complexity` violation *fails* the
  build.
- `.editorconfig` fixes LF, UTF-8, final newline, trimmed trailing whitespace, 2-space
  indent for js/ts/json/yml.

**Non-portable**: ESLint 10 + Prettier + `eslint-config-prettier` are replaced in
worca-next by oxlint + oxfmt + `effect-tsgo`. Port the *intent* and the numbers
(§8 has a reconciliation table), not the config file.

---

## 4. Effect TS patterns actually used

Usage census over `packages/backend/src` + `packages/shared/src` (grep counts):
`Effect.gen` 380, `Effect.succeed` 115, `Effect.fail` 90, `Schema.Struct` 120,
`Schema.decodeUnknown` 37, `Schema.optional` 73, `Schema.Literal` 42,
`Schema.Union` 10, `Context.Tag` 13, `Data.TaggedError` 24, `Effect.catchTag` 13,
`Effect.catchAll` 13, `Clock.*` 29, `Ref.*` 18, `Layer.effect` 8,
`Layer.provideMerge` 5, `ManagedRuntime` 11, `Effect.log*` 29.
**Zero** `Context.Service`, `Effect.Service`, `Schema.TaggedError`, `Schema.Class`,
`HttpApi`, `HttpClient`, `Stream`, `Effect.acquireRelease` (verified with
`grep -rn --include='*.ts'` over `packages/`).

### 4.1 Services: `Context.Tag` + records of functions (Effect 3 spelling)

All 13 services are declared as an interface of `readonly` methods plus a tag whose
first type argument is the self type:

`packages/backend/src/modules/auth/domain.ts:26-33`

```ts
export class AuthConfig extends Context.Tag('AuthConfig')<
  AuthConfig,
  AuthConfigService
>() {}

export const makeAuthConfig = (
  config: AuthConfigService,
): Layer.Layer<AuthConfig> => Layer.succeed(AuthConfig, config);
```

The full set: `Hasher`, `RateLimiterService`, `TaskRegistry`, `Sinks`, `Queue`,
`Outbox`, `W4pConfig`, `WayForPay`, `AuthConfig`, `AuthRepo`, `WhitePayConfig`,
`WhitePay`, `ChargePipeline`. The class is *only* an identity token — the stated rule
(`infra/task-registry.ts:10-12`):

```ts
/**
 * "Functions, not classes": the class below is only a Context.Tag identity token;
 * the service implementation is a record of functions.
 */
```

Implementations are objects of arrow functions, built by `Layer.succeed` for pure
services and `Layer.effect`/`Layer.sync` when construction needs the context:

- Pure: `HasherLive = Layer.succeed(Hasher, { hashPassword, verifyPassword, … })`
  (`infra/hasher.ts:91`).
- Stateful, no external resource: `TaskRegistryLive = Layer.sync(TaskRegistry, () => {
  const handlers = new Map(…); … })` (`infra/task-registry.ts:30`).
- Resource-bound: `QueueLive`/`OutboxLive`/`WayForPayLive`/`WhitePayLive`/
  `AuthRepoLive`/`SinksLive` use `Layer.effect(Tag, Effect.gen(…))` and `yield*` their
  dependencies; note the layers are usually *variadic factories* taking their config
  as a plain parameter (`SinksLive(config)`, `SqlLive(config)`,
  `rateLimiterLayer(rps)`, `makeAuthConfig(cfg)`, `makeW4pConfig(cfg)`), not layers
  that read env.

Two data-access styles coexist, and the evolution is documented as a convention:

1. **Old style — tag + layer** (`auth/data-access.ts:54-57,106-116`): `AuthRepo` tag,
   `AuthRepoLive = Layer.effect(AuthRepo, Effect.map(SqlClient.SqlClient, (sql) => ({ … })))`.
2. **New style — plain factory returning the interface** (`payment/data-access.ts:51,557`,
   `checkout/data-access.ts:225`, `sinks/data-access.ts:82`,
   `charge/data-access.ts`, `outbox/data-access.ts`):
   `export const makePaymentRepo = (sql: SqlClient.SqlClient): PaymentRepo => ({ … })`.
   Consumers call it with the `SqlClient` they already have, typically from a route
   handler (`const sql = yield* SqlClient.SqlClient;` then
   `const repo = makePaymentRepo(sql)`), or once at a composition root.

The rule that resolves the apparent inconsistency is `docs/16-conventions.md` §11:

> A domain step (a matcher, an applier, …) is a plain function the domain calls; its
> type lives in the module, its implementations are composed as plain values and
> passed in as parameters. Reach for a `Context.Tag` + `Layer` only for a real
> runtime resource (Sql, the queue, the outbox) or a genuine swap boundary —
> pluggability alone (AC8) is satisfied by passing a function.

So: repository *interfaces* are plain types; tags are for resources/lifecycle
(`SqlClient`, queue, outbox, rate limiter, registry) and for config slices that must
be injectable (auth config, provider config). This is the single most transferable
architectural rule in the repo.

### 4.2 Layer composition: one composition root per process

`packages/backend/src/runtime.ts` is the only place the graph is wired. HTTP runtime
(`runtime.ts:56-72`):

```ts
export const makeAppLayer = (config: AppConfig) =>
  Layer.mergeAll(
    HasherLive,
    makeAuthConfig({ adminToken: config.adminToken, sessionTtlSeconds: config.sessionTtlSeconds }),
    whitePayLayer(config),
    // `provideMerge` keeps `SqlClient` in the runtime's context, so route handlers
    // and the `/health` readiness probe run queries on it directly.
    AuthRepoLive.pipe(Layer.provideMerge(SqlLive(config.database))),
  );

export const makeAppRuntime = (config: AppConfig) =>
  ManagedRuntime.make(makeAppLayer(config));

export type AppRuntime = ReturnType<typeof makeAppRuntime>;
```

Worker runtime (`runtime.ts:102-130`) builds bottom-up with `provideMerge` so that each
level's outputs stay available:

```ts
const base = Layer.mergeAll(TaskRegistryLive, SqlLive(config.database), wayForPayLayer(config));
const withSinks = Layer.provideMerge(SinksLive(config.sinks), base);
const pipeline = makeChargePipelineLayer(
  (sql) => makeCompositeMatcher([...]),      // plain-function factory
  (sql) => makeCheckoutApplier(...),         // plain-function factory
);
const withQueue = Layer.provideMerge(QueueLive, withSinks);
const withOutbox = Layer.provideMerge(OutboxLive, withQueue);
return Layer.provideMerge(pipeline, withOutbox);
```

Key properties, all deliberate and commented:

- **One `ManagedRuntime` per process**, created at the Fastify plugin boundary
  (`plugins/runtime.plugin.ts:12-20`), disposed via `onClose`:
  `fastify.addHook('onClose', () => runtime.dispose())`.
- **`ManagedRuntime.make` is lazy** — constructing it opens no DB connection;
  `PgClient.layer` connects on the first `run*`. That is what keeps `buildApp()` and
  connection-free unit tests hermetic (`runtime.ts:28-35` comment). A DB-backed
  readiness probe (`/health` running `SELECT 1`) is the first `run*`.
- Running from transport: `runtimeOf(request.server).runPromise(effect)` inside the
  route helper (`infra/http/route.ts:54`); worker side: `runFork(bootWorker(config))`
  when `WORKER_ENABLED=true` (`main.ts:26-28`) or `runPromise` in `worker.ts:25`.
- A layer factory that takes function builders instead of requiring extra tags —
  `makeChargePipelineLayer(makeMatcher, makeApplier)` (`charge/domain.ts:858-882`) —
  so the pipeline's context is only real resources (`Sql`, `Outbox`, `Queue`).
- Config slices are layers (`makeAuthConfig`, `makeW4pConfig`, `makeWhitePayConfig`),
  so the domain never reads `process.env`; `auth/domain.ts:17-18`: "The auth config
  slice, injected as an Effect dependency so the domain never reads `process.env`".

Flaw worth noting: the tag key and class name drift —
`export class ChargePipeline extends Context.Tag('PaymentPipeline')<…>`
(`charge/domain.ts:847`). In Effect, the string is the runtime identity; two services
with the same string alias each other. Convention should be: **tag key === class
name**.

### 4.3 Schema: the single source of truth, types derived

`packages/shared/src/schemas/*.ts` is sliced **by entity**, and each slice owns its
schemas, its numeric enums, and its constants (`docs/16` §6). Canonical example,
`packages/shared/src/schemas/payment.ts:82-127`:

```ts
export const Payment = Schema.Struct({
  id: Schema.String,
  externalUserId: Schema.String,
  amount: Schema.Int, // integer minimal currency units
  currency: CurrencySchema,
  method: PaymentMethodSchema,
  period: Schema.String,
  status: PaymentStatusSchema,
  recurring: Schema.Boolean,
  currentPeriodStart: Schema.Date,
  currentPeriodEnd: Schema.Date,
  nextPaymentDate: Schema.Date,
  recurringTokenRef: Schema.NullOr(Schema.String),
  firstFailureAt: Schema.NullOr(Schema.Date),
  retryAttempt: Schema.Int,
  cancelRequestedAt: Schema.NullOr(Schema.Date),
  metadata: Schema.NullOr(Metadata),
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
});

export type Payment = Schema.Schema.Type<typeof Payment>;

export const CreatePayment = Payment.pipe(
  Schema.omit('id', 'createdAt', 'updatedAt', 'cancelRequestedAt', 'metadata'),
  Schema.extend(Schema.Struct({ metadata: Schema.optional(Schema.NullOr(Metadata)) })),
);
export type CreatePayment = Schema.Schema.Type<typeof CreatePayment>;
```

Rules actually enforced by review (`docs/16` §6, §9, §10):

- **Types are always derived** — `Schema.Schema.Type<typeof X>`, never hand-written
  interfaces mirroring a schema. 120 `Schema.Struct`s vs 0 interface mirrors in
  `shared`.
- **Derived variants via `Schema.omit` / `Schema.extend` / `Schema.pipe`**, never
  duplicated: `CreateAuthToken = AuthToken.pipe(Schema.omit('id', 'createdAt'))`
  (`shared/src/schemas/auth.ts:22`), `CreateSession = Session.pipe(Schema.omit(…))`,
  `PaymentDetail = Schema.Struct({ ...Payment.fields, charges: Schema.Array(ChargeFixation) })`.
  Backend-only request shapes are derived the same way:
  `CreateOperatorRequest = Schema.extend(CreateOperator, Schema.Struct({ password: Schema.Redacted(Schema.String) }))`
  (`auth/routes.ts:23-26`).
- **Numeric enums at rest, mirrored by `Schema.Enums`**:
  `enum PaymentStatus { Active = 0, PastDue = 1, RenewalFailed = 2, Cancelled = 3 }`
  + `Schema.Enums(PaymentStatus)`; external event vocabulary is string literals
  instead (`EVENT_NAMES` → `Schema.Literal(...EVENT_NAMES)`), because it is an
  external contract (`shared/src/schemas/event.ts:15-51`).
- **Discriminated unions for anything that varies by a discriminant**
  (`docs/16` §10): `DomainEvent = Schema.Union(InitialPaymentSucceededEvent, …)`
  (19 variants, `event.ts:496-518`), `MatchResult` on `matched`/`kind`
  (`charge/contracts.ts:117`). The carve-out is explicit: deliberately opaque
  provider payloads stay `Schema.Record({ key: Schema.String, value: Schema.Unknown })`
  and are documented as boundary bags, not domain shapes.
- **Decode only at boundaries** (37 `Schema.decodeUnknown` sites):
  - HTTP request body — inside the route helper, `Schema.decodeUnknownEither(def.input)(request.body)`
    (`infra/http/route.ts:51`);
  - queue payloads — `handleChargeEvent` decodes `Charge` and turns `ParseError` into a
    **defect** (`Effect.die`) because an undecodable queue message is a bug, not a
    retryable condition (`charge/domain.ts:675-685`);
  - provider responses — `Schema.decodeUnknown(schema, { onExcessProperty: 'preserve' })(body)`
    (`wayforpay/client.ts:155`, `whitepay/client.ts:169`), so an unexpected provider
    field never drops an event;
  - stored idempotency responses — decode on replay, encode before store
    (`infra/db/idempotency.ts:66-73`).
- **Encode on the way out** — `Schema.encode(def.output)(out)` in the route helper
  (`infra/http/route.ts:56`).
- `Schema.optionalWith(..., { default: () => true })` is used for defaults that must
  materialize in the decoded value (`shared/src/schemas/checkout.ts:384`), and
  `Schema.optional(...)` where "absent" must stay distinguishable
  (`exactOptionalPropertyTypes` makes this distinction real).

### 4.4 Errors: `Data.TaggedError` classes that render themselves

This repo is on Effect 3, so errors are `Data.TaggedError`, **not**
`Schema.TaggedError`, and they are *classes with methods* (the one place classes are
allowed besides tags):

`packages/backend/src/infra/http/errors.ts:5-11`

```ts
export class Unauthorized extends Data.TaggedError('Unauthorized')<{
  readonly reason: string;
}> {
  toHttp(): HttpReply {
    return { status: 401, body: { error: 'Unauthorized' } };
  }
}
```

24 such classes in 7 files: `infra/http/errors.ts` (Unauthorized, Forbidden,
InvalidCredentials, Conflict, AlreadySubscribed, OptionUnavailable, MethodLocked,
NotFound, UnprocessableEntity, ChangeUnavailable), `infra/hasher.ts` (`HashError`),
`infra/sinks.ts` (`SinkError`), `billing/scheduler.ts`, `checkout/domain.ts`,
`wayforpay/errors.ts`, `whitepay/errors.ts`.

The mapping is **one transform, one default** (`infra/http/reply.ts:22-25`):

```ts
export const toHttp = (error: unknown): HttpReply =>
  isRenderable(error)
    ? error.toHttp()
    : { status: 500, body: { error: 'Internal Server Error' } };
```

and it is applied at exactly one place in the request path (`infra/http/route.ts:61`):

```ts
Effect.catchAll((error) => Effect.succeed(toHttp(error))),
```

So an unmapped failure (`SqlError`, `HashError`, a defect) is always a generic 500 —
internal text never leaks. `docs/16` §7 states this as the rule ("Errors own their
HTTP mapping"), and `CLAUDE.md` repeats it. Details that make it work:

- Error payloads carry domain fields, not prose: `Conflict({ field })`,
  `NotFound({ resource })`, `AlreadySubscribed({ externalUserId })`, and where the
  frontend must branch, an explicit machine `code` (`code: 'already_subscribed'`), never
  the human message (comment in `errors.ts:40-45`).
- Expected SQL failures are mapped with `Effect.catchTag('SqlError', …)`:
  `insertOperator` maps `23505` → `Conflict` via `onUniqueViolation('login')`
  (`auth/data-access.ts:66-77`, `infra/db/pg-errors.ts:20-27`); everything else
  re-fails unchanged.
- "Impossible" states are **defects**, not errors: `requireRow` dies with
  `'expected a RETURNING row'` (`infra/db/rows.ts:8-13`); undecodable queue payloads
  die (`charge/domain.ts:681-685`); an invalid rate config dies inside its layer
  (`infra/rate-limiter.ts:26-30`).
- Authorization failures are domain errors raised by `requireRole`
  (`auth/domain.ts:54-59`), and the transport only resolves the credential to an
  `Actor` — never decides authorization (`docs/16` §3).
- The queue dispatcher captures `exit` (typed failures **and** defects) so a throwing
  handler becomes a failed attempt, not a process crash (`CLAUDE.md` §5).

**Coupling to flag**: domain modules import `Forbidden`/`Unauthorized` from
`infra/http/errors.ts`, so the domain depends on transport classes. The repo accepts
this; §8 recommends the Effect 4 alternative (schema-backed error in contracts + a
status annotation/mapping at the API edge).

### 4.5 HTTP: no `HttpApi`, no `HttpClient` — Fastify + a homegrown route DSL

This matters because worca-next's server already uses `HttpApi`/`HttpApiBuilder`
(`apps/server/src/server.ts`). The studied repo has **zero** `HttpApi`/`HttpClient`
usage; its HTTP story is:

1. **Fastify 5 + `@fastify/autoload`**, two passes in `app.ts:69-83`: system
   `plugins/` first (config → logger → runtime → error handler, wired by
   `fastify-plugin` `dependencies: ['config']`), then `modules/` with
   `maxDepth: 2`, `dirNameRoutePrefix: false`, and a `matchFilter` that loads **only**
   `routes.ts` and `*.plugin.ts` — `domain.ts`/`data-access.ts` are never autoloaded.
2. **Body handling hardened in `app.ts:21-67`**: `logger.redact: ['req.headers.authorization']`,
   `bodyLimit: 262_144`, strict JSON parsing (malformed → 400, never `{}`), a raw-body
   capture so HMAC-signing webhooks verify exact bytes, and a tolerant parser for
   provider form-encoded callbacks.
3. **A colocated route DSL** (`infra/http/route.ts:14-66`) — the one convention worth
   porting in spirit:

```ts
export interface RouteDef<In, InEnc, Out, OutEnc, R> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly input: Schema.Schema<In, InEnc>;
  readonly output: Schema.Schema<Out, OutEnc>;
  readonly status?: number;
  readonly handler: (input: In, request: FastifyRequest) => Effect.Effect<Out, unknown, R>;
}

export const makeRoute = <R, ER>(runtimeOf: (app) => ManagedRuntime<R, ER>) =>
  (fastify, def) => fastify.route({
    method: def.method,
    url: def.path,
    handler: async (request, reply) => {
      const decoded = Schema.decodeUnknownEither(def.input)(request.body);
      const result = Either.isLeft(decoded)
        ? INVALID_BODY
        : await runtimeOf(request.server).runPromise(
            def.handler(decoded.right, request).pipe(
              Effect.flatMap((out) => Schema.encode(def.output)(out)),
              Effect.map((body) => ({ status: def.status ?? 200, body })),
              Effect.catchAll((error) => Effect.succeed(toHttp(error))),
            ),
          );
      reply.status(result.status).send(result.body);
    },
  });
```

   Each module binds it once: `const route = makeRoute((app: FastifyInstance) => app.runtime);`
   then declares method/path/input/output/status/handler in one literal
   (`auth/routes.ts:65-102`, `checkout/routes.ts`, `payment/routes.ts`,
   `quarantine/routes.ts`).
4. **Transport-only concerns stay in routes**: bearer extraction
   (`infra/http/bearer.ts`, reimplemented per module as `operatorActor`), BFF shared
   secret gate (`assertBffSecret`), idempotency-key header (`assertIdempotencyKey`,
   `idempotencyKeyOf` + `withIdempotencyKey`), path/query reads, UUID/format checks.
   Domain receives a decoded command.
5. **Readiness over liveness**: `/health` bypasses the DSL and runs
   `checkHealth().pipe(Effect.timeout('5 seconds'))`, returning 503 on failure
   (`modules/health/{domain,routes}.ts`).
6. **Idempotency ledger** for non-idempotent mutations (`infra/db/idempotency.ts`):
   claim row in one transaction, run the effect, store the encoded response, replay on
   duplicate; null key opts out.

**Weakness to not copy**: path params and query strings are read by casting —
`(request.params as { readonly id: string }).id`, `(request.query as {...})` — only the
body is schema-validated. `payment/routes.ts:83-96` hand-coerces repeated `status`
query params. This is exactly where `HttpApi`'s typed path/query params are stronger
(§8).

### 4.6 SQL: `@effect/sql-pg` with tagged templates, camelCase-quoted columns

Connection layer is deliberately dumb (`infra/db.ts:16-24`):

```ts
export const SqlLive = (config: DatabaseConfig) =>
  PgClient.layer({
    host: config.host, port: config.port, database: config.database,
    username: config.user,
    password: Redacted.make(config.password),
    ssl: config.ssl,
  });
```

No `transformResultNames`/`transformQueryNames`: **DB columns are the shared-schema
field names verbatim**, hence double quotes around every camelCase identifier, so "a
row is the entity shape verbatim across db, backend, and frontend — the
single-source-of-truth rule" (`infra/db.ts:6-15`).

Repository conventions, consistently applied:

- `sql<Row>`…`` tagged templates with bound parameters (never string concat):
  `SELECT id, alias, role, "createdAt" FROM auth_tokens WHERE "tokenHash" = ${tokenHash}`.
- **Column lists derived from the schema**, not typed by hand
  (`infra/db/columns.ts:7-10`):

```ts
export const columnList = (fields: Record<string, unknown>): string =>
  Object.keys(fields).map((name) => `"${name}"`).join(', ');
```

  used as `const COLUMNS = columnList(Payment.fields);` then
  `SELECT ${sql.unsafe(COLUMNS)} FROM payments …` (`payment/data-access.ts:239-244`),
  so SQL cannot drift from the schema.
- **`RETURNING` + `requireRow`** for writes that must produce one row
  (`insertAuthToken`, `insertOperator`, `insertSession`,
  `auth/data-access.ts:59-96`).
- **Option for optional reads**: `.pipe(Effect.map((rows) => Option.fromNullable(rows[0])))`
  — no null returns in service signatures (`AuthRepo.findOperatorByLogin`).
- **Transactions** via `sql.withTransaction(...)` (idempotency ledger,
  `infra/db/idempotency.ts:89-91`; outbox publish `outbox/domain.ts:35-64`).
- **Row locks where invariants live**: `SELECT … FOR UPDATE` in `lockById`, and
  `… LIMIT ${limit} FOR UPDATE SKIP LOCKED` in `findDue`
  (`payment/data-access.ts:274,279-285`); the queue claim flips status in the same
  statement as the `SKIP LOCKED` select (`CLAUDE.md` §5).
- **Postgres error mapping is generic infra**, not per module:
  `pgErrorCode(SqlError)` reads `error.cause.code`, `onUniqueViolation(field)` maps
  `23505` → `Conflict` (`infra/db/pg-errors.ts`).
- **BigInt/decimal care**: `@effect/sql-pg` returns column types; the repo stores money
  as `integer` minor units (`Schema.Int`), and enum columns as `smallint`, so no
  decimal type is needed.
  Timestamps are `timestamptz` and `Schema.Date`; the period math uses a canonical
  billing timezone (`AT TIME ZONE 'Europe/Kyiv'`, `payment/data-access.ts:250-251`).
- **`@effect/sql-pg` gotcha** documented in `CLAUDE.md` §5: `sql.in(list)` renders
  values *without* the `IN` keyword, so write `` `"col" IN ${sql.in(list)}` ``.
- **Migrations are typed Effect modules**, not `.sql` files, loaded by
  `PgMigrator` + `fromFileSystem` (`infra/migrator.ts:19,41`), compiled to
  `dist/migrations` so the same relative path works under `tsx` and `node dist`.
  Each migration's default export is an Effect of ordered `sql` statements
  (`migrations/0001_auth.ts:19-70`). Applied at server startup **before** serving
  (`main.ts:14-19`), or via `db:migrate`; never by the worker. `migrator.ts:48-70`
  adds a **fail-closed check**: a database whose applied `(id, name)` set has no
  matching file refuses to boot (renumbered/rebased migration lines cannot be silently
  skipped).

### 4.7 Config: hand-rolled env loaders + `Redacted` — no `Effect.Config`

`config.ts` is 456 lines, one interface + one loader per concern
(`DatabaseConfig`, `QueueConfig`, `WayForPayConfig`, `WhitePayConfig`,
`SchedulerConfig`, `WorkerConfig`, `SinksConfig`, aggregated into `AppConfig`).
Patterns:

```ts
export interface WayForPayConfig {
  readonly merchantAccount: string;
  readonly merchantSecretKey: Redacted.Redacted;
  readonly merchantPassword: Redacted.Redacted;
  readonly apiUrl: string;
  readonly rateLimitRps: number;
  readonly pollerEnabled: boolean;
  …
}

const loadWayForPayConfig = (): WayForPayConfig => ({
  merchantAccount: process.env['W4P_MERCHANT_ACCOUNT'] ?? '',
  merchantSecretKey: Redacted.make(process.env['W4P_SECRET_KEY'] ?? ''),
  …
});
```

- Every value comes from `process.env['NAME']` (bracket access, forced by
  `noPropertyAccessFromIndexSignature`), with inline defaults; no validation library,
  no zod.
- **Secrets are `Redacted`** and unwrapped only at the use site (`Redacted.value(...)`),
  never logged; `PgClient` receives `Redacted.make(config.password)`.
- A guarded numeric helper exists because a bad override would kill a whole layer
  (`config.ts:1-9`):

```ts
const positiveNumber = (raw: string | undefined, fallback: number): number => {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};
```

- The env contract is documented **in two committed examples** (`.env.example` for
  dev, `.env.prod.example` for deploy) with a comment per variable, including gated
  feature flags (`SCHEDULER_ENABLED=false`, `W4P_POLLER_ENABLED=false`,
  `WHITEPAY_ENABLED=false`) and `DB_SSL=require|verify-full` semantics.
- Config reaches the domain only through layers/parameters (§4.2), so modules stay
  env-free and testable (`makeAuthConfig({...})` in tests).
- Booleans are parsed strictly: `process.env['X'] === 'true'`.

**Gap**: fully hand-rolled means no fail-fast validation at startup (a typo'd
`DB_PORT=abc` becomes `NaN` and surfaces later), and config.ts is 16 KB in one file —
over worca-next's 300-line file budget. §8 proposes Effect 4 `Config` + per-concern
modules.

### 4.8 Logging: two systems, split by process

- **HTTP/worker process lifecycle + transport**: Fastify's pino logger
  (`app.ts:21` with `redact: ['req.headers.authorization']`), `app.log.error` in
  `main.ts`, and a small error-handler plugin that logs 5xx as error and 4xx as warn
  while never leaking internal text (`plugins/error-handler.plugin.ts:15-28`).
  `plugins/logger.plugin.ts` is an explicit seam ("no-op in the skeleton") for custom
  log config/redaction.
- **Inside Effects**: `Effect.logInfo/Warning/Error` (29 sites), typically with
  structured annotations and no string concatenation of payloads
  (`charge/contracts.ts:91-98`):

```ts
export const settlementAnomaly = (reason: string, event: Charge) =>
  Effect.logError(`SETTLEMENT_ANOMALY ${reason}`).pipe(
    Effect.annotateLogs({
      idemKey: event.idemKey,
      externalRef: event.externalRef,
      source: event.source,
    }),
  );
```

  Log codes are greppable uppercase tokens (`SETTLEMENT_ANOMALY`, `REFUND_BACKFILL`,
  `DEAD_LETTER`) so alerts can key on them; periodic work logs tick success/failure
  (`queue/dispatcher.ts:87,130`, `wayforpay/poller.ts:96,104`,
  `billing/scheduler.ts:158,486`).
- No `Logger` layer is installed in production: Effect's default logger goes to
  console, while pino owns the request log. So the OTel-style "one logger" story is
  *not* achieved here; it is two streams.
- Tests replace the logger to assert log lines: `Logger.make(...)` +
  `Effect.provide(Logger.replace(Logger.defaultLogger, logger))`
  (`billing/test/scheduler.test.ts:301-305`, `checkout/test/matcher.test.ts:160-167`),
  and `Logger.withMinimumLogLevel(LogLevel.None)` to silence noise
  (`charge/test/domain.test.ts:1801`).

### 4.9 Background work: durable queue + `TaskRegistry` + dispatcher

Outbox pattern with a Postgres-only queue (`docs/09`; `CLAUDE.md` §5):

- `Queue` service (`infra/queue/service.ts:23-42`) exposes `enqueue` (idempotent write)
  and `run(options)` (dispatch loop); it is a tag because it owns real resources.
- `TaskRegistry` (`infra/task-registry.ts`) is a dependency-free in-memory map
  `messageType → handler`; modules register handlers from the worker boot, not from
  their routes (`worker-boot.ts:90-125`).
- Three-layer idempotency invariants: ingest dedup `UNIQUE(messageType, idemKey)` +
  `ON CONFLICT DO NOTHING`; claim exclusivity via `FOR UPDATE SKIP LOCKED` + same-
  statement flip; handler idempotency via deterministic ids. Mutable `messages` row for
  current status, append-only `raw_events`/`attempts`/`message_status_events` logs;
  every status change appends its log row in the same statement.
- The dispatcher captures `exit` so defects are recorded as failed attempts
  (`infra/queue/dispatcher.ts`), with retry policy in `infra/queue/policy.ts`.
- Worker is a **separate entrypoint** (`worker.ts`) but can be forked in-process by the
  server when `WORKER_ENABLED=true` (`main.ts:26-28`); migrations are only the server's
  job.

This is the most opinionated part of the repo and the least portable as-is (it is a
whole subsystem). The portable ideas: durable outbox before integration delivery,
one idempotent `enqueue`, handler registry as a plain map, dispatcher records
failures/defects instead of crashing.

### 4.10 Testing as an Effect layer (detail in §5)

`@effect/vitest` is used for its `it.effect` only — 214 call sites across the repo,
with **no** `it.scoped` / `it.live` / `it.layer` test variants. Layers are provided
inline with `Effect.provide(...)`, never via a test-runner layer fixture:

```ts
const authLayer = (adminToken = ADMIN) =>
  Layer.mergeAll(HasherLive, makeAuthConfig({ adminToken: Redacted.make(adminToken), sessionTtlSeconds: 3600 }));

it.effect('verifyBootstrapToken yields an Admin actor for the env token', () =>
  verifyBootstrapToken(Redacted.make(ADMIN)).pipe(
    Effect.map((actor) => { expect(Option.isSome(actor)).toBe(true); … }),
    Effect.provide(authLayer()),
  ),
);
```
(`modules/auth/test/domain.test.ts:16-33`)

`expect` is imported from `'vitest'` in almost every file (only one file takes
`describe, expect, it` from `@effect/vitest`), so `@effect/vitest` is used strictly as
the Effect-aware `it`, not as an assertion library.

---

## 5. Testing conventions

**Two tiers, strictly separated** (`docs/16` §5, `CLAUDE.md` §11, `README.md`):

| Tier | Glob | Runner | Environment | Contents |
| --- | --- | --- | --- | --- |
| Unit/integration | `src/modules/{m}/test/*.test.ts` (+ `infra/test`, `shared/test`, `frontend/src/**/*.test.ts`) | `npm test` → `turbo run test` → Vitest | hermetic, **no Postgres** | pure logic, schema decoding, domain functions with in-test fakes, provider clients with injected `fetch` |
| E2E scenario | `*.e2e.ts` | `npm run test:e2e` → `tsx test/e2e/run.ts` | real Postgres in Docker, real server/pipeline | full slices, concrete assertions |

Counts: 59 `*.test.ts`, 15 `*.e2e.ts`; backend `vitest.config.ts` includes
`src/**/*.test.ts` only, which is the mechanism that keeps `*.e2e.ts` out of the unit
gate (`test/` holds only the e2e runner). Build tsconfig excludes both test tiers.

**Vitest wiring**: root `vitest.config.ts` uses `test.projects:
['packages/*/vitest.config.ts']` (the `vitest.workspace.ts` mentioned in the plan was
not used); each package config sets `name`, `environment: 'node'`, its own `include`,
and `vite-tsconfig-paths` for `@/`. Backend additionally inlines `@fastify/autoload`
so autoload's dynamic imports resolve the alias in tests
(`packages/backend/vitest.config.ts:12-19`). Cross-package `@billing-service/*`
resolves through **built `dist`** because turbo `test` depends on `^build` — a
deliberate tradeoff documented in `docs/11` (running a package's tests directly with
`vitest` requires a prior build).

**The "no test-only production code" rule** (`docs/16` §4) is unusual and important:

> We do **not** ship in-memory repositories, fakes, or branches that only run under
> test. Test the code that actually deploys.
> Unit-test everything **pure or free of external resources**. Behavior bound to an
> external resource (Postgres) is covered by **integration / e2e** tests against the
> real thing.

In practice, fakes exist **inside test files** — plain objects implementing the repo
interface, with `Effect.die('unused')` on methods the scenario must not touch
(`modules/payment/test/domain.test.ts:57-100`):

```ts
const makeFakeRepo = (existing: Payment | null) => {
  let inserted: unknown = null;
  const repo: PaymentRepo = {
    findActiveRecurringByExternalUser: () =>
      Effect.succeed(existing === null ? Option.none() : Option.some(existing)),
    insert: (input) => Effect.sync(() => { inserted = input; return { ... }; }),
    transaction: (effect) => effect,
    lockById: () => Effect.succeed(…),
    findById: () => Effect.die('unused'),
    …
  };
  return { repo, getInserted: () => inserted };
};
```

Interfaces are deliberately **flat and injectable** (`PaymentRepo` is one object of
functions), which is what makes this cheap. The tradeoff is visible: `PaymentRepo` has
29 methods and every fake repeats all of them (compile error if a method is added —
`CLAUDE.md` §11 says "when a repo interface gains a method, update every fake in the
same change").

**E2E design** (`packages/backend/test/e2e/run.ts`) — worth copying almost verbatim:

- `docker compose -f docker-compose.e2e.yml up -d --wait` (postgres:16, tmpfs data,
  `127.0.0.1:5544`), teardown `down -v` in `finally`.
- **One throwaway database per scenario**: `CREATE DATABASE test_<i>_<uuid>`, run the
  **real migrations**, `setAppEnv(db)` (process.env pointed at it), `buildApp()`,
  `app.listen({ port: 0 })`, run the scenario over HTTP, `app.close()`, `DROP DATABASE
  … WITH (FORCE)` in `finally` — then a sweeper asserts **0 leaked `test_*`
  databases** (`run.ts:103-138,194-206`). This is the "DB-bound behavior is proven
  against the real thing, and isolation is structural" answer.
- Scenarios are typed data, not ad-hoc scripts; HTTP scenarios get
  `{ baseUrl, query }` where `query` runs `psql` inside the container
  (`run.ts:120-130`). Effect scenarios drive the worker pipeline directly with
  `{ config, query }` after enabling sinks with one SQL UPDATE
  (`run.ts:145-165`) — so the same harness covers both transport and background paths.
- Edge cases load the **real Cloudflare Pages BFF handler** from the frontend package
  and invoke it with a synthetic event, and sign WayForPay callbacks with the real
  signature helpers (`test/e2e/http-harness.ts`).
- `CLAUDE.md` §11: "Assert concrete values, not just 'no throw' — that is what earns
  their cost."

**Time and determinism**: `Clock` is used in domain code (29 sites), and `TestClock`
appears only in the two files that need time control (`billing/test/scheduler.test.ts`,
`sinks/test/crm.test.ts`), with `TestClock.setTime`/`adjust`/`Duration` and
`Fiber`/`Deferred` for bounded loops. No global fake timers, no sleeps in tests.

**Frontend tests**: Node environment, Vue SSR rendering of pages to strings
(`packages/frontend/vitest.config.ts:5-17`), so no browser needed; Playwright is not
used (that is worca-next's addition).

---

## 6. Naming, imports, module boundaries

**Naming**

- Files: lowercase `kebab` or single word by role — `routes.ts`, `domain.ts`,
  `data-access.ts`, `contracts.ts`, `live.ts`, `poller-state.ts`,
  `snake-case.ts`; tests `*.test.ts` / `*.e2e.ts`; migrations `NNNN_snake_name.ts`.
- Services/tags: PascalCase (`AuthRepo`, `ChargePipeline`), implementations
  `XLive` or `makeX` (`HasherLive`, `SinksLive`, `makePaymentRepo`,
  `makeCheckoutRepo`, `makeAuthConfig`, `makeRoute`);
- Functions are verbs: `requireRole`, `authenticateToken`, `insertAuthToken`,
  `findById`, `handleChargeEvent`, `process`, `publish`, `deliverEvent`,
  `checkHealth`; guards `assertBffSecret`, `assertIdempotencyKey`; derived SQL
  helpers `columnList`, `requireRow`, `pgErrorCode`, `onUniqueViolation`.
- Errors: PascalCase nouns (`Conflict`, `AlreadySubscribed`, `MethodLocked`,
  `W4pOrderNotFoundError` for provider errors), `_tag` === class name; provider error
  prefix disambiguates (`W4p…`).
- Enum members PascalCase numeric (`PaymentStatus.PastDue = 1`); event names
  `snake_case` strings; log codes `UPPER_SNAKE`.
- Route paths are lowercase with `:param` (`/api/payment/:id/cancel`,
  `/api/providers/:provider/callback`); `/operator/*` for the operator surface.
- JSON fields camelCase end-to-end (DB columns are the same, double-quoted).

**Imports**

- Cross-package: `@billing-service/shared` — never a relative path across packages.
- Intra-package: `@/…` mapping to `src`, with explicit `.js` extension under NodeNext
  (`import { SqlLive } from '@/infra/db.js';`). No `../../..` ladders anywhere
  (`README.md` "Conventions"; `docs/10` D1).
- `import type` for every type-only import (forced by `verbatimModuleSyntax`); this is
  pervasive for shared schema-derived types.
- Import grouping is by convention only: node builtins → external (incl.
  `@billing-service/*`) → `@/` internal, each separated by a blank line (see
  `runtime.ts:1-26` for the maximal example).
- Desktop of the dependency graph: backend may import shared; shared imports only
  `effect`; frontend imports shared types; **no Effect in the frontend**.

**Module boundaries** (canonical statement in `docs/16`, enforced by review)

1. **Public shapes live in `shared`, sliced by entity**; a module's `contracts.ts` is
   *only* for shapes that must not be public — auth's `Redacted` secret-carrying
   bodies (`auth/routes.ts:20-31`), internal queue payloads
   (`charge/contracts.ts` `Charge`/`RebindPayload`, `outbox/contracts.ts`,
   `payment/contracts.ts` notify payloads), provider response schemas.
2. **Cross-module vocabularies that are not one entity** also live in `shared`
   (`event.ts` names, `message.ts` queue message types); modules re-export rather than
   hardcode strings (`charge/contracts.ts:19-24`).
3. **Transport never leaks into domain** — domain functions take domain commands
   (`docs/16` §2; `CreateOperatorCommand = CreateOperator & { password: Redacted }`).
4. **Authorization is domain** (`requireRole`), transport only resolves credentials.
5. **Provider-specific code lives in the provider module** — signing, callback
   parsing, hosted purchase form, API client all in `wayforpay/` (and `whitepay/` as a
   second implementation of the same shape); `checkout`/pipeline stay
   processor-agnostic (`docs/16` §12; provider module has 12 files, the checkout module
   imports only its public surface).
6. **Shared logic is extracted to `infra/`, never copy-pasted** — `requireRow`, PG
   error mapping, `columnList`, rate limiter, idempotency ledger (`docs/16` §13).
7. **`domain.ts` is the default home** for matchers/appliers/builders; separate files
   only for a genuinely distinct concern (`docs/16` §13).
8. Dependency direction inside a module: `routes.ts` → `domain.ts` → `data-access.ts`
   interface; `data-access.ts` never imports `domain.ts`; `infra/` never imports
   `modules/` — enforced by review only: no ESLint import/boundary plugin is
   configured in this repo, which makes it an unwritten convention (our oxlint config
   already has `import/no-cycle`, so we can make it mechanical).

---

## 7. CI and release conventions

**There is no CI.** No `.github/`, no `.gitlab-ci.yml`, no pipeline config anywhere
(root listing; `find . -name '.github'` empty). `docs/10-project-setup-spec.md` lists
"CI/CD pipelines, production deploy automation" under **Non-Goals**. This is a gap,
not a convention — do not copy it.

What exists instead:

- **Local gates** (documented as the definition of done): `npm run lint`
  (ESLint + `prettier --check`), `npm run typecheck` (turbo, `tsc -p … --noEmit`),
  `npm test` (turbo + Vitest, builds first), `npm run test:e2e` (Docker required,
  manual), plus the plan's verification list that includes booting **built** output
  (`node packages/backend/dist/main.js`), not just `tsx` (`docs/11` "Verification").
- **Git discipline** (`CLAUDE.md` §12): "**Never amend or rewrite git history** — only
  add a commit or `git revert`. No `git commit --amend`, no history-rewriting
  rebase/reset." Atomic commits; every spec/plan/design doc must be committed under
  `docs/` in the numbered sequence (`.omc/` working artifacts do not count).
- **Deployment artifacts**: one multi-stage `packages/backend/Dockerfile` producing
  **one image, two entrypoints** — default `node packages/backend/dist/main.js`
  (migrations at startup, then serves), overridden with `dist/worker.js` for the
  worker container. `node:22-bookworm-slim` (glibc, so argon2 prebuilt loads), builder
  runs `npm ci` → `npx turbo run build --filter=@billing-service/backend`, runner does
  `npm ci --omit=dev` and copies only `dist`; `USER node`. `.dockerignore` excludes
  host `node_modules`/`dist`.
- **Environment contract as code**: `.env.example` (dev) and `.env.prod.example`
  (deploy; DigitalOcean Managed Postgres with `DB_SSL=require`, gated feature flags)
  are committed and comment-documented; real secrets never committed.
- **Dev/DB environment**: `docker-compose.yml` (dev Postgres 16 bound to
  `127.0.0.2:5432`, project hostname `billing-service.local` via `/etc/hosts` to avoid
  port clashes), `docker-compose.test.yml` (isolated 127.0.0.2:5433),
  `docker-compose.e2e.yml` (ephemeral tmpfs, 127.0.0.1:5544).
- **No release versioning**: root and packages are `private: true`, all versions
  pinned at `0.1.0`; no CHANGELOG, no changesets, no publish. "Release" means
  deploying the image.
- **Version pinning discipline** (`docs/11` "Toolchain version pins"): TypeScript
  pinned to `^6.0.3` (TS 7 native compiler unsupported by typescript-eslint 8.63),
  ESLint 10, Vitest `^3.2.7` (pinned by `@effect/vitest@0.29` peer range) — i.e.
  versions are chosen by compatibility, with the reason written down, instead of
  floating to latest.

---

## 8. Adopt / adapt / reject for worca-next

Our current stack (verified in this workspace): pnpm 10 + catalog pinned versions,
Effect **4.1.2**, TS 7.0.2, Vitest 5.1.0, oxlint 1.92 + oxfmt 0.77 +
`@effect/tsgo`/`effect-tsgo` diagnostics, `@effect/language-service`, lefthook,
Stryker, Playwright, `HttpApi`/`HttpRouter` (`apps/server/src/server.ts`), packages
`contracts` / `domain` / `db` + `apps/server`, `PGlite` and `Pg` layers
(`packages/db/src/client.ts`), DDD/moderular ADR (`docs/adr/0001-modular-ddd.md`),
`noEmit` + `Bundler` + `allowImportingTsExtensions` (`.ts`-suffixed imports).

### 8.0 Effect 3 → Effect 4 API translation (do this before copying any snippet)

| billing-service (Effect 3.21.4) | worca-next (Effect 4.1.2) |
| --- | --- |
| `class X extends Context.Tag('X')<X, S>() {}` | `class X extends Context.Service<X, S>()('X') {}` (verified in `node_modules/effect/src/Context.ts:209`) |
| `Data.TaggedError('X')<{ a: A }>` | `Schema.TaggedError<X>()('X', { a: Schema.A })` (`node_modules/effect/src/Schema.ts:17926`); for HTTP contracts prefer `Schema.Error` + `HttpApiSchema.status(code)` or the predefined `HttpApiError.*` (`node_modules/effect/src/http-api/HttpApiError.ts`) |
| `makeRoute(runtimeOf)` + `fastify.route` | `HttpApi` + `HttpApiEndpoint` + `HttpApiBuilder.layer` (already the law in `apps/server`) |
| `@fastify/autoload` route/plugin discovery | explicit group composition in `apps/server/src/server.ts` (`Layer.provide([SystemHandlers, RunsHandlers])`) |
| `ManagedRuntime.make` + `runPromise` per app | `HttpApiBuilder.layer` + `Layer.launch(ServerLive)` (already used; `NodeRuntime.runMain`) |
| `process.env` hand-rolled loader | Effect `Config` / `ConfigProvider` with `Config.redacted` |
| `Layer.effect/succeed/mergeAll/provideMerge` | same names exist in Effect 4 (verified `src/Layer.ts`) — snippets port unchanged |
| `Schema.Struct/omit/extend/Enums/Union/Literal` | same; `Schema.Error`/`Schema.Class` are additionally available and encouraged for contracts |
| Class-style `extends Context.Service<Self, Shape>()` + records of functions | keep the "implementation is a record of functions" rule; it is orthogonal to the tag API |

### ADOPT (with the evidence that justifies it)

1. **Strict tsconfig flag set as a package** — especially
   `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`,
   `noPropertyAccessFromIndexSignature`, `useUnknownInCatchVariables`,
   `noImplicitReturns`. Ours already has most; add the missing ones deliberately and
   write the consequence next to each flag (`docs/standards` page, mirroring
   `CLAUDE.md` §4). Keep `noEmit`/`Bundler`/`.ts` extensions — do **not** import
   NodeNext + `tsc-alias` (see REJECT).
2. **Contracts package sliced by entity, schema-first, types derived.** Our
   `packages/contracts` already exists; enforce the four rules that carry the value:
   (a) every type is `Schema.Schema.Type<typeof X>`; (b) create/update shapes are
   `Schema.omit`/`Schema.extend`, never re-declared; (c) numeric-at-rest enums via
   `Schema.Enums` when the value is persisted, string literals when it is an external
   wire contract; (d) discriminant variation is a `Schema.Union`, with an explicit,
   documented carve-out for genuinely opaque payloads (not a general escape hatch).
   Cite: `shared/src/schemas/payment.ts:82-127`, `auth.ts:22`, `event.ts:496-518`,
   `docs/16` §6/§9/§10.
3. **Errors: one tag per failure + one mapping point + 500 default.** In Effect 4 this
   becomes stronger than the original: declare contract errors with `Schema.Error`
   (fields are schemas, so they serialize and appear in OpenAPI), annotate the status
   with `HttpApiSchema.status(409)` or reuse `HttpApiError.Conflict`, and keep exactly
   one catch-all in the API layer. Adopt the *policy* from `infra/http/reply.ts:22-25`
   and `docs/16` §7: an unmapped failure is `500 Internal Server Error` with no
   internal text. Adopt the "expected SQL failure mapped explicitly
   (`catchTag` + SQLSTATE 23505 → Conflict)" pattern from
   `infra/db/pg-errors.ts:20-27`, but put it in `packages/db`, not in the API layer.
4. **Composition root per process, config as layer arguments.** One module that owns
   the graph (`runtime.ts` equivalent) per entrypoint (`apps/server`, future worker);
   layers as `makeX(config)`/`xLive(config)` functions so tests can build them from
   literals and domain code never reads env. Adopt the `Layer.provideMerge` chain
   idiom where a layer's dependencies must stay visible downstream.
5. **"Tag only for a real resource or a genuine swap boundary; everything else is a
   plain function passed in."** (`docs/16` §11). This is the best-fit rule for our
   DDD split: `db` owns `SqlClient`/repositories; `domain` receives plain dependencies
   and returns Effects. It directly prevents the tag sprawl the repo itself evolved
   away from (`auth/data-access.ts` tag style → `makePaymentRepo` factory style).
6. **Boundary decoding discipline**: decode request/queue/provider payloads with
   schemas; encode outputs; `onExcessProperty: 'preserve'` for third-party responses;
   treat an undecodable internal queue payload as a defect (`Effect.die`), not a
   retryable error. Cite `infra/http/route.ts:51-57`, `charge/domain.ts:675-685`,
   `wayforpay/client.ts:155`.
7. **SQL conventions**: quoted camelCase identifiers equal to contract field names;
   column lists derived from `Schema.fields` (`infra/db/columns.ts`); `RETURNING` +
   `requireRow`; `Option.fromNullable(rows[0])` instead of null; `sql.withTransaction`;
   `FOR UPDATE`/`SKIP LOCKED` where the invariant demands it; integer minor units and
   UTC timestamps; SQLSTATE→typed-error mapping. Port `columnList` and `requireRow`
   into `packages/db` almost verbatim.
8. **Migrations as typed modules + startup application + applied-set check.**
   `infra/migrator.ts` is directly portable conceptually (we already use
   `PgMigrator`/`PgliteMigrator` with a record loader in `packages/db/src/client.ts`);
   add the `unmatchedApplied` fail-closed check (`migrator.ts:33-70`) — it protects
   against a database migrated by another branch.
9. **Two-tier testing with structural isolation.** Hermetic unit tests for pure logic;
   scenario tests against a real database with a throwaway database per scenario and a
   leaked-DB assertion (`test/e2e/run.ts:117-138,194-206`); `it.effect` from
   `@effect/vitest` with inline `Effect.provide`; fakes only inside test files (never
   in `src`); assert concrete values, not just "no throw". We can make this cheaper
   than billing-service: our `PGlite` layer gives a hermetic *integration* tier with
   real SQL, so reserve Docker/Postgres for e2e (three tiers instead of two). Adopt
   `TestClock` for time (only where time matters, as they do).
10. **Docs discipline**: a canonical conventions doc (`docs/16-conventions.md`) that
    supersedes earlier specs with an explicit "supersedes" note; decisions written as
    D1..Dn with alternatives and rejection reasons (`docs/10`); numbered, committed
    specs/plans; load-bearing invariants (idempotency, no-card-data, raw journal)
    written as rules that must not be weakened to make a test pass. Our
    `docs/adr/` + `docs/standards/` should do the same.
11. **The route DSL principle**, not its implementation: one declaration site per
    endpoint with method + path + input schema + output schema + status + Effect
    handler, decoding and error mapping handled once. `HttpApiEndpoint` already gives
    us this declaratively — keep endpoints and handlers colocated by module, and keep
    transport-only work (credential extraction, idempotency header) out of the domain.

### ADAPT (keep the idea, change the mechanism or the guardrail)

1. **Fastify route DSL → `HttpApi` endpoints.** The DSL's guarantees (decode, run on
   the runtime, encode, map errors) are built into `HttpApi`; what we must carry over
   is *one place per route definition* and *one error mapping*. Where billing-service
   casts `request.params`/`request.query` (`payment/routes.ts:64,83-96`), we get typed
   params/payloads for free — do not regress by hand-parsing.
2. **`toHttp()` on domain errors → status mapping at the API edge.** billing-service's
   domain imports transport error classes; we should keep `contracts`/`domain`
   transport-free and map `Schema.Error` → status in the API layer via
   `HttpApiSchema.status`/`HttpApiError`. Reason: our `domain` package is intended to
   be reusable by workers/jobs and must not know HTTP.
3. **Config loaders → Effect `Config` + per-concern modules.** Keep: `Redacted` for
   secrets, bracket-access idiom not needed, one interface per concern, documented
   `.env.example` contract, env-gated feature flags, `positiveNumber`-style guards.
   Change: use `Config`/`ConfigProvider` for composability and startup validation, and
   split `config.ts` per concern to respect our 300-line file cap. Do not keep a
   456-line config file.
4. **Logging: adopt the annotation style, fix the split.** Keep greppable event codes
   and `Effect.annotateLogs` for structured fields; wire **one** JSON `Logger` layer in
   Effect 4 (so request logs and Effect logs share a sink/correlation id) instead of
   pino + default console logger.
5. **Repository style: pick one.** billing-service's newer `makeXRepo(sql)` factory is
   simpler than tag+layer; our `packages/db` currently exposes `RunsRepository.layer`.
   Keep Layer for the *resource-owning* repository (transaction scope, test override of
   the whole DB) but adopt the flat interface + `Effect.die('unused')`-friendly shape
   so tests can build partial fakes cheaply. Do not mix styles module-by-module the way
   billing-service did.
6. **Test file size and shape.** Adopt the two-tier layout (`src/**/*.test.ts` +
   separate e2e runner) and colocated `test/` directories, but **do not** adopt
   1,800–2,000-line test files (`charge/test/domain.test.ts` is 1,827 lines,
   `renewal.e2e.ts` 2,022). Our oxlint config already warns at 300 lines for src and
   disables some caps for tests; add a *soft* cap for test files and split by scenario.
7. **`TaskRegistry`/durable queue**: adopt the invariants (outbox before delivery,
   unique `(messageType, idemKey)`, `SKIP LOCKED` claim, append-only attempt/status
   logs, dispatcher captures `exit`), but not the subsystem wholesale; we do not yet
   have a queue requirement. Record it as an ADR candidate for when we do.
8. **Numeric enums at rest**: adopt only if we actually persist them; otherwise
   `Schema.Literal` unions are cheaper. The rule to keep is "one owner per enum, no
   magic numbers at call sites" (`docs/16` §6), not the numeric representation itself.
9. **Module names**: `payment` (singular entity) vs `sinks`/`contacts` (plural
   collections) is inconsistent in the studied repo. Pick a rule (e.g. singular for
   aggregates, plural for services/connectors) and state it.

### REJECT (do not copy, with reasons)

1. **npm workspaces + Turborepo** — we use pnpm workspaces + `catalog:` + `pnpm -r`;
   turbo's cache adds a build-ordering dependency (`test dependsOn ^build`) that we
   deliberately avoid by resolving workspace packages to `src` (`tsconfig` `paths` +
   Vitest `resolve.alias`, per `AGENTS.md` "Imports and aliases"). Adopting turbo would
   force a build step before tests, which contradicts our `effect-tsgo` no-emit flow.
2. **ESLint 10 + Prettier** — replaced by oxlint/oxfmt + `effect-tsgo diagnostics`.
   Copy the intent, not the config. Note the thresholds conflict and we must pick one
   set (see table below); do not add a second linter.
3. **NodeNext + `tsc -b` + `tsc-alias` + emitted `dist` + `.js` import extensions** —
   our packages are consumed as source (TS 7/Bundler, `allowImportingTsExtensions`,
   `.ts` extensions). Copying this would double the build story and break Vitest alias
   resolution that `AGENTS.md` requires to stay in sync.
4. **Fastify 5 + `@fastify/autoload` + `fastify-plugin` decorators + pino** — our
   server is `HttpApi`/`HttpRouter`/`NodeHttpServer`. Adopting Fastify would mean two
   HTTP stacks; the autoload convention also hides wiring that `HttpApiBuilder.layer`
   makes explicit and type-checked.
5. **`Data.TaggedError` + `Context.Tag`** — superseded in Effect 4. Copying them would
   produce code that type-checks but loses `Schema.Error` wire contracts/OpenAPI and
   diverges from the Effect 4 idioms our linter (`effect-tsgo`) understands.
6. **Domain errors carrying `toHttp()`** — couples `domain` to HTTP; reject the
   coupling, keep the single-default-500 *behavior* at the edge.
7. **Unvalidated `request.params`/`request.query` casts** — reject outright; our
   `HttpApi` endpoints validate params/payloads. The studied repo's
   `payment/routes.ts:83-96` hand-coerces query params, including a hand-rolled enum
   filter; that is a bug farm.
8. **`process.env` reads scattered through loaders with no fail-fast** — reject the
   absence of startup validation (a `NaN` port or empty secret must fail boot with a
   clear message).
9. **Huge single files** — `config.ts` 456 lines, `checkout/routes.ts` 1,166,
   `charge/domain.ts` 882, `billing/scheduler.ts` 493. Our `max-lines: 300` /
   `max-lines-per-function: 80` is the better guardrail; split by concern
   (`domain/`, `matchers/`, `appliers/`) rather than growing one file.
10. **Opaque `Record<string, unknown>` payloads as a habit** — the repo documents its
    carve-outs well (`docs/16` §10), but a new project should default to typed schemas
    and only reach for opacity at a proven third-party boundary.
11. **No CI** — do not inherit the gap. Our lefthook gives pre-push coverage; add a
    GitHub Actions workflow (lint, `effect-tsgo` typecheck+diagnostics, Vitest,
    Stryker on critical modules) and a `pnpm test:e2e` job. billing-service's
    "verification list" in `docs/11` (boot built output; per-tool alias check) is a
    good template for what CI should run.
12. **`vitest.workspace.ts` / per-package `vitest.config.ts` with tests against built
    `dist`** — we have a single root `vitest.config.ts` with aliases to `src`; keep it.
    Port the *tier separation* (`include` globs) and per-package naming only if we add
    more apps.

### Threshold reconciliation (pick one set of numbers for worca-next)

| Rule | billing-service | worca-next today | Recommendation |
| --- | --- | --- | --- |
| complexity | error 10 | warn 10 | keep 10; make error once the codebase stabilizes |
| max-depth | error 3 | error 3 | keep 3 |
| max-lines-per-function | error 60 | error 80 | tighten to 60 for `packages/*`, keep 80 for `apps/*` if needed |
| max-params | error 4 | error 3 | keep 3 (stricter); pass an options object |
| max-nested-callbacks | error 3 | error 3 | keep 3 |
| max-statements | error 15 | warn 15 | keep 15 |
| max-lines (file) | — | warn 300 | keep 300; make it error for `packages/` |
| import cycles | not enforced | error (`import/no-cycle`) | keep ours — billing-service relies on review |
| import order | convention only | `import/first`, `newline-after-import` | add a sorting rule (or document the convention) |

---

## 9. Sources

Repository: <https://github.com/NextTickIT/billing-service> @ `bebb19f`, clone at
`.tools/research/billing-service/` (gitignored). All paths below are relative to that
clone.

**Configuration / tooling**

- `package.json`, `tsconfig.base.json`, `tsconfig.json`, `turbo.json`,
  `eslint.config.js`, `prettier.config.js`, `.prettierignore`, `.editorconfig`,
  `.gitignore`
- `packages/{shared,backend,frontend}/package.json`,
  `packages/{shared,backend,frontend}/tsconfig.json`,
  `packages/{shared,backend}/tsconfig.build.json`
- `vitest.config.ts`, `packages/{backend,shared,frontend}/vitest.config.ts`

**Docs (the written conventions)**

- `CLAUDE.md` — authoritative rule list (§1–§14)
- `docs/16-conventions.md` — canonical module/code conventions (§1–§13)
- `docs/10-project-setup-spec.md` — D1–D10 decisions, AC1–AC12, non-goals (no CI)
- `docs/11-project-setup-plan.md` — tooling pins, alias strategy, verification list
- `docs/08-vertical.md` — vertical slices vs horizontal boundaries, dependency direction
- `docs/06-api.md`, `docs/07-events.md` — API surface, event envelope
- `README.md` — package table, import/TS/lint/test conventions, local setup
- `docs/00`–`docs/34` — domain specs (queue `09`, auth `12`–`13`, provider `14`–`15`,
  `25`–`29`, events/refunds `07`, `22`, `33`, `34`)

**Runtime / composition**

- `packages/backend/src/runtime.ts` — `makeAppLayer`, `makeAppRuntime`,
  `makeWorkerLayer`, laziness rationale
- `packages/backend/src/{app,main,worker,worker-boot,types,db-migrate}.ts`
- `packages/backend/src/plugins/{config,logger,runtime,error-handler}.plugin.ts`

**HTTP / errors**

- `packages/backend/src/infra/http/{route,errors,reply,bearer,bff-secret,idempotency-key,raw-body,retry}.ts`
- `packages/backend/src/modules/{auth,payment,checkout,quarantine}/routes.ts`
- `packages/backend/src/modules/health/{domain,routes}.ts`

**Domain / schema / data**

- `packages/shared/src/index.ts`, `shared/src/schemas/{index,auth,payment,event,checkout,charge,delivery,message,sink,identity}.ts`
- `packages/backend/src/infra/db.ts`, `infra/db/{columns,rows,pg-errors,idempotency}.ts`
- `packages/backend/src/modules/auth/{domain,data-access,routes}.ts`
- `packages/backend/src/modules/payment/{domain,data-access,matcher,period,retry,cancel,contracts,routes}.ts`
- `packages/backend/src/modules/charge/{domain,contracts,data-access}.ts`
- `packages/backend/src/modules/outbox/{domain,contracts,data-access}.ts`
- `packages/backend/src/modules/checkout/{domain,data-access}.ts`
- `packages/backend/src/modules/wayforpay/{client,signature,callback,purchase,poller,contracts,mapping,errors,config}.ts`
- `packages/backend/src/modules/sinks/{live,domain,data-access,routes}.ts`

**Infra services**

- `packages/backend/src/infra/{hasher,rate-limiter,sinks,task-registry,migrator}.ts`
- `packages/backend/src/infra/queue/{service,store,dispatcher,policy}.ts`
- `packages/backend/src/migrations/0001_auth.ts` (representative), `0010_payment_period.ts`
- `packages/backend/src/config.ts`, `.env.example`, `.env.prod.example`

**Tests**

- `packages/backend/src/modules/auth/test/domain.test.ts`
- `packages/backend/src/modules/payment/test/domain.test.ts`
- `packages/backend/src/modules/wayforpay/test/client.test.ts`
- `packages/backend/src/modules/billing/test/scheduler.test.ts` (TestClock/Logger)
- `packages/backend/test/e2e/run.ts`, `test/e2e/http-harness.ts`
- `packages/backend/src/modules/charge/test/{e2e-harness.ts,pipeline.e2e.ts}`
- `packages/shared/test/schema.test.ts`
- `packages/frontend/src/modules/checkout/test/checkout-page.test.ts` (Vue SSR tier)

**Effect 4 counterparts verified locally** (for §8.0, read-only):
`worca-next/node_modules/effect/src/Context.ts` (`Context.Service`),
`node_modules/effect/src/Schema.ts` (`Schema.TaggedError`),
`node_modules/effect/src/http-api/{HttpApiSchema,HttpApiError}.ts`
(`status`, `Schema.Error`), `node_modules/effect/src/Layer.ts`
(`effect`/`succeed`/`mergeAll`/`provideMerge`), `node_modules/effect/src/ManagedRuntime.ts`.

---

### Appendix: quick "do/don't" card for a new Effect TS module

- **Do** derive the type from the schema; put the schema in `contracts`, not in the
  module.
- **Do** declare one `Schema.Error` (or `Schema.TaggedError`) per failure you intend to
  branch on; let everything else collapse to one 500 mapping at the API edge.
- **Do** give the layer its config as a parameter (`makeX(config)`), never read
  `process.env` below the composition root.
- **Do** use a `Context.Service` only for a resource with a lifecycle or a real swap
  boundary; pass plain functions/records for everything else.
- **Do** decode at every boundary (request, queue, provider, stored JSON); encode on
  the way out; preserve unknown provider fields.
- **Do** keep SQL identifiers identical to contract fields (quoted camelCase), derive
  column lists from the schema, and map SQLSTATE to typed errors.
- **Do** test pure logic hermetically, and prove DB-bound behavior against a real
  database with per-scenario isolation and concrete assertions.
- **Don't** cast request params/queries; don't put HTTP mapping into the domain; don't
  add in-memory repositories to `src`; don't grow a file past the configured cap; don't
  rewrite git history; don't leave a decision undocumented.
