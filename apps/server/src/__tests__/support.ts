/* eslint-disable max-lines -- one shared HTTP test harness; splitting would scatter the app compositions. */
import {
  ArtifactsRepository,
  ProjectWorkspacePathConflict,
  ProjectsRepository,
  RunEventsRepository,
  RunsRepository,
  StepsRepository,
  WorkflowsCasRepository,
  WorkflowsRepository,
} from "@worca-next/db"
import {
  MockEngineLive,
  mockEngineLive,
  type EngineAdapter,
  type OmpConfig,
  type OmpDoctorReport,
} from "@worca-next/engines"
import { ApiErrorEnvelope, RunStatusSchema, type RunId } from "@worca-next/contracts"
import { AgentRegistry, ArtifactStore, engineRouterLive } from "@worca-next/execution"
import { OmpPreflight } from "../omp-preflight-service.ts"
import { makeGuardrailModes, type GuardrailModesState } from "../guardrail-registry.ts"
import type { Project } from "@worca-next/domain"
import { Effect, Layer, Logger, Option, References, Schema, type Scope } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { ApiFoundationLayer, executionLive } from "../server.ts"
import { InstanceIdentityLive } from "../identity.ts"

import { outboxTestLayer, worktreeTestLayer } from "./support-runtime.ts"

/** The workflow services as one provider: CAS builds on the repository, so the
 *  repository is provided to it and re-exported for the handlers. */
export const workflowsMemoryRuntime = WorkflowsCasRepository.layerMemory.pipe(
  Layer.provideMerge(WorkflowsRepository.layerMemory),
)

/** The artifact bytes store for HTTP tests (memory: no FS). */
export const artifactStoreMemory = ArtifactStore.layerMemory

/** The step registry for HTTP tests (T5.5a read endpoint); executor writes land
 *  in T5.5c. */
export const stepsMemoryRuntime = StepsRepository.layerMemory

/** The v0 agent registry for HTTP tests: empty by default (keyed nodes then get
 *  a structured V4), overridable with a seed for registry-port tests. */
export const agentRegistryMemory = AgentRegistry.layerMemory()

/** One in-process web app from a router layer (same pipeline as ServerLive,
 *  without a socket). `disableLogger` stays on unless the test asserts logs. */
export const makeWebApp = (
  appLayer: Layer.Layer<never, never, HttpRouter.HttpRouter>,
  options: { readonly logs?: boolean } = {},
): {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
} => HttpRouter.toWebHandler(appLayer, { disableLogger: options.logs !== true })

/** One in-test guardrail store with a known default; no process-global state. */
export const guardrailTestLayer = makeGuardrailModes("normal").layer

/** The run wire shape decoded from response text (one copy for every server test). */
export const RawRunSchema = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  status: RunStatusSchema,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  startedAt: Schema.optional(Schema.String),
  finishedAt: Schema.optional(Schema.String),
  guardrails: Schema.optional(Schema.String),
})
export type RawRun = typeof RawRunSchema.Type

export const decodeRun = Schema.decodeUnknownSync(Schema.fromJsonString(RawRunSchema))
export const decodeRuns = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(RawRunSchema)),
)
export const decodeEnvelope = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

export const isLiveStatus = (run: RawRun): boolean =>
  run.status === "starting" || run.status === "working"

export const isTerminalStatus = (status: string): boolean =>
  status === "done" || status === "failed" || status === "cancelled"

/** Poll one run until `predicate`, bounded (real time; the caller's clock). */
export const pollUntil = (
  handler: (request: Request) => Promise<Response>,
  id: string,
  predicate: (run: RawRun) => boolean,
): Effect.Effect<RawRun> => {
  const attempt = (remaining: number): Effect.Effect<RawRun> =>
    Effect.gen(function* () {
      if (remaining <= 0) {
        return yield* Effect.die("run did not reach the awaited state")
      }

      const response = yield* getJson(handler, `/api/runs/${id}`)
      const body = yield* jsonOf(response, decodeRun)

      if (predicate(body)) {
        return body
      }

      yield* Effect.yieldNow

      return yield* attempt(remaining - 1)
    })

  return attempt(4000)
}

export const pollTerminal = (
  handler: (request: Request) => Promise<Response>,
  id: string,
): Effect.Effect<RawRun> => pollUntil(handler, id, (run) => isTerminalStatus(run.status))

export const jsonOf = <A>(response: Response, decode: (text: string) => A): Effect.Effect<A> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decode,
  )

export const releaseApp = (app: { readonly dispose: () => Promise<void> }): Effect.Effect<void> =>
  Effect.promise(app.dispose)

/** Acquire/release one in-process app for a test. */
export const scopedAppOf = <App extends { readonly dispose: () => Promise<void> }>(
  factory: () => App,
): Effect.Effect<App, never, Scope.Scope> =>
  Effect.scoped(Effect.acquireRelease(Effect.sync(factory), releaseApp))

/** GET with optional request headers (request-id tests). */
export const getJson = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  headers: Record<string, string> = {},
): Effect.Effect<Response> =>
  Effect.promise(() => handler(new Request(`http://localhost${path}`, { headers })))

export interface CapturedLog {
  readonly message: unknown
  readonly level: string
  readonly annotations: Readonly<Record<string, unknown>>
}

/** A logger that records every event's message + log annotations (fields). */
export const captureLogger = (entries: CapturedLog[]): Logger.Logger<unknown, void> =>
  Logger.make<unknown, void>((options) => {
    entries.push({
      message: options.message,
      level: options.logLevel,
      annotations: { ...options.fiber.getRef(References.CurrentLogAnnotations) },
    })
  })

const messageText = (message: unknown): string =>
  Array.isArray(message) ? message.map(String).join(" ") : String(message)

const logsWith = (entries: readonly CapturedLog[], event: string): readonly CapturedLog[] =>
  entries.filter((entry) => messageText(entry.message) === event)

export const requestLogs = (entries: readonly CapturedLog[]): readonly CapturedLog[] =>
  logsWith(entries, "http.request")

export const errorLogs = (entries: readonly CapturedLog[]): readonly CapturedLog[] =>
  logsWith(entries, "http.error")

/** A doctor that always succeeds; the real doctor spawns `omp`, which CI must
 *  never do. Tests that need a failure build `OmpPreflight.layerOf` themselves. */
const DOCTOR_OK: OmpDoctorReport = { version: "18.16.0", major: 18, rpc: true }

export const preflightTestLayer = (report: OmpDoctorReport = DOCTOR_OK) =>
  OmpPreflight.layerOf(Effect.succeed(report))

/** Execution services over the shared repositories: the real router graph, with
 *  the in-memory event store, the given mock engine and a deterministic fake
 *  OMP engine (the adapter's own tests cover real OMP framing). */
export const executionTestLayer = (
  engine: Layer.Layer<EngineAdapter> = MockEngineLive,
  options: {
    readonly omp?: Layer.Layer<EngineAdapter> | undefined
    readonly ompConfig?: ((runId: RunId) => OmpConfig | undefined) | undefined
    readonly events?: Layer.Layer<RunEventsRepository> | undefined
  } = {},
) =>
  executionLive({
    events: options.events ?? RunEventsRepository.layerMemory,
    engine: engineRouterLive({
      mock: engine,
      omp: options.omp ?? mockEngineLive(),
      ...(options.ompConfig === undefined ? {} : { ompConfig: options.ompConfig }),
    }),
  })

/** The production API pipeline with the in-memory repositories — the one app
 *  every runs route test drives, so HTTP behaviour is asserted end to end. */
export const runsTestApp = (
  repository: Layer.Layer<RunsRepository> = RunsRepository.layerMemory,
  engine: Layer.Layer<EngineAdapter> = MockEngineLive,
  options: {
    readonly preflight?: Layer.Layer<OmpPreflight>
    readonly modes?: GuardrailModesState
    readonly ompEngine?: Layer.Layer<EngineAdapter>
    readonly ompConfig?: ((runId: RunId) => OmpConfig | undefined) | undefined
    readonly registry?: Layer.Layer<AgentRegistry>
    readonly artifacts?: Layer.Layer<ArtifactsRepository>
    readonly events?: Layer.Layer<RunEventsRepository> | undefined
    readonly artifactStore?: Layer.Layer<ArtifactStore>
  } = {},
) => {
  const preflight = options.preflight ?? preflightTestLayer()
  const modes = options.modes ?? makeGuardrailModes("normal")
  const app = ApiFoundationLayer.pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(
      executionTestLayer(engine, {
        omp: options.ompEngine,
        ompConfig: options.ompConfig,
        events: options.events,
      }),
    ),
    Layer.provide(modes.layer),
    Layer.provide(preflight),
    Layer.provide(repository),
    Layer.provide(ProjectsRepository.layerMemory),
    Layer.provide(workflowsMemoryRuntime),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(options.artifactStore ?? artifactStoreMemory),
    Layer.provide(options.artifacts ?? ArtifactsRepository.layerMemory),
    Layer.provide(options.registry ?? agentRegistryMemory),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
  )

  return makeWebApp(app)
}

/** The same in-process app with the projects repository under test (runs stay
 *  in-memory; the projects routes are what these tests drive). */
export const projectsTestApp = (
  repository: Layer.Layer<ProjectsRepository> = ProjectsRepository.layerMemory,
  registry: Layer.Layer<AgentRegistry> = agentRegistryMemory,
) => {
  const app = ApiFoundationLayer.pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(executionTestLayer()),
    Layer.provide(guardrailTestLayer),
    Layer.provide(preflightTestLayer()),
    Layer.provide(repository),
    Layer.provide(RunsRepository.layerMemory),
    Layer.provide(workflowsMemoryRuntime),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(registry),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
  )

  return makeWebApp(app)
}

/** The same runs app with a capture logger, for asserting `http.error` events. */
export const runsLoggingTestApp = (
  entries: CapturedLog[],
  repository: Layer.Layer<RunsRepository> = RunsRepository.layerMemory,
  options: {
    readonly engine?: Layer.Layer<EngineAdapter>
    readonly preflight?: Layer.Layer<OmpPreflight>
  } = {},
) => {
  const engine = options.engine ?? MockEngineLive
  const preflight = options.preflight ?? preflightTestLayer()
  const loggerLayer = Logger.layer([captureLogger(entries)])
  const appLayer = ApiFoundationLayer.pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(executionTestLayer(engine)),
    Layer.provide(guardrailTestLayer),
    Layer.provide(preflight),
    Layer.provide(repository),
    Layer.provide(ProjectsRepository.layerMemory),
    Layer.provide(workflowsMemoryRuntime),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(agentRegistryMemory),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(loggerLayer),
  )

  return makeWebApp(appLayer, { logs: true })
}

/** A projects repository double that enforces the DB's workspace-path UNIQUE
 *  constraint (the memory layer mirrors only the primary key), so the route-level
 *  409 mapping is asserted without a database. */
export const conflictingRepositoryLayer: Layer.Layer<ProjectsRepository> = Layer.effect(
  ProjectsRepository,
  Effect.gen(function* () {
    const store = yield* Effect.sync(() => new Map<string, Project>())
    const paths = yield* Effect.sync(() => new Set<string>())

    return ProjectsRepository.of({
      insert: (project) =>
        paths.has(project.workspacePath)
          ? Effect.fail(new ProjectWorkspacePathConflict({ workspacePath: project.workspacePath }))
          : Effect.sync(() => {
              store.set(project.id, project)
              paths.add(project.workspacePath)
            }),
      findById: (id) => Effect.sync(() => Option.fromUndefinedOr(store.get(id))),
      list: Effect.sync(() => [...store.values()]),
      delete: (id) =>
        Effect.sync(() => {
          const existing = store.get(id)

          if (existing !== undefined) {
            paths.delete(existing.workspacePath)
          }

          store.delete(id)
        }),
    })
  }),
)

/** The projects app with a capture logger (error-log assertions). */
export const projectsLoggingTestApp = (
  entries: CapturedLog[],
  repository: Layer.Layer<ProjectsRepository> = ProjectsRepository.layerMemory,
) => {
  const loggerLayer = Logger.layer([captureLogger(entries)])
  const appLayer = ApiFoundationLayer.pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(executionTestLayer()),
    Layer.provide(guardrailTestLayer),
    Layer.provide(preflightTestLayer()),
    Layer.provide(repository),
    Layer.provide(RunsRepository.layerMemory),
    Layer.provide(workflowsMemoryRuntime),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(agentRegistryMemory),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(loggerLayer),
  )

  return makeWebApp(appLayer, { logs: true })
}

/** DELETE with no body (204 assertions). */
export const deleteRequest = (
  handler: (request: Request) => Promise<Response>,
  path: string,
): Effect.Effect<Response> =>
  Effect.promise(() => handler(new Request(`http://localhost${path}`, { method: "DELETE" })))

/** POST a JSON body (raw, so an undecodable payload can be asserted). */
export const postJson = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: unknown,
): Effect.Effect<Response> =>
  Effect.promise(() =>
    handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    ),
  )

export { outboxTestLayer, worktreeTestLayer } from "./support-runtime.ts"
