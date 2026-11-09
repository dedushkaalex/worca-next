import {
  ApiErrorEnvelope,
  RunIdSchema,
  RunNotFound,
  type ApiErrorBody,
} from "@worca-next/contracts"
import {
  ArtifactsRepository,
  ProjectsRepository,
  RunsRepository,
  UnexpectedSqlError,
} from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Cause, DateTime, Effect, Exit, Layer, Schema } from "effect"
import { newRun, transitionRun, Run } from "@worca-next/domain"
import { HttpServer } from "effect/http"
import { describe, expect, it } from "vitest"
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiTest,
} from "effect/http-api"
import { NotFoundEnvelope, invalidRequest, toApiError, toTransitionError } from "../api/errors.ts"
import { storage } from "../application/storage-defects.ts"
import { Api } from "../api/index.ts"
import { ProjectsHandlers, RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { apiPipeline } from "../server.ts"
import {
  getJson,
  makeWebApp,
  postJson,
  releaseApp,
  runsTestApp,
  workflowsMemoryRuntime,
  agentRegistryMemory,
  artifactStoreMemory,
  stepsMemoryRuntime,
  executionTestLayer,
  outboxTestLayer,
  worktreeTestLayer,
  preflightTestLayer,
  guardrailTestLayer,
} from "./support.ts"

const ApiClient = HttpApiTest.groups(Api, ["system", "runs"])

const TestLayer = Layer.mergeAll(
  SystemHandlers,
  RunsHandlers,
  ProjectsHandlers,
  HttpServer.layerServices,
).pipe(
  Layer.provide(outboxTestLayer),
  Layer.provide(worktreeTestLayer),
  Layer.provide(executionTestLayer()),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(workflowsMemoryRuntime),
  Layer.provide(stepsMemoryRuntime),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(agentRegistryMemory),
  Layer.provide(stepsMemoryRuntime),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(ProjectsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

const decodeBody = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

const runId = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

/** A throwaway API for the failure classes the runs routes cannot reach yet. */
class ProbeApi extends HttpApi.make("probe").add(
  HttpApiGroup.make("probe", { topLevel: true }).add(
    HttpApiEndpoint.get("params", "/probe/params/:id", {
      params: { id: Schema.Int },
      success: Schema.Int,
    }),
    HttpApiEndpoint.get("query", "/probe/query", {
      query: { limit: Schema.Int },
      success: Schema.Int,
    }),
    HttpApiEndpoint.get("defect", "/probe/defect", { success: Schema.Int }),
    HttpApiEndpoint.get("encode", "/probe/encode", { success: Schema.NonEmptyString }),
  ),
) {}

const ProbeHandlers = HttpApiBuilder.group(ProbeApi, "probe", (handlers) =>
  Effect.succeed(
    handlers.handleAll({
      params: ({ params }) => Effect.succeed(params.id),
      query: ({ query }) => Effect.succeed(query.limit),
      defect: () => Effect.die(new Error("probe defect")),
      encode: () => Effect.succeed(""),
    }),
  ),
)

const probeApp = () =>
  makeWebApp(
    apiPipeline(HttpApiBuilder.layer(ProbeApi)).pipe(
      Layer.provide(ProbeHandlers),
      Layer.provide(HttpServer.layerServices),
    ),
  )

const bodyOf = (response: Response): Effect.Effect<ApiErrorBody> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decodeBody,
  )

const expectEnvelope = (
  response: Response,
  status: number,
  body: ApiErrorBody,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    assert.strictEqual(response.status, status)
    assert.deepStrictEqual(yield* bodyOf(response), body)
  })

layer(TestLayer)("worca-next API", (test) => {
  test.effect("answers the health endpoint", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const health = yield* client.health()
      assert.strictEqual(health.service, "worca-next")
    }),
  )

  test.effect("creates a run and reads it back", () => {
    const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

    return Effect.gen(function* () {
      const client = yield* ApiClient
      const created = yield* client.runs.create({ payload: { prompt: "Add /search", mock: true } })
      assert.strictEqual(created.status, "waiting")

      const fetched = yield* client.runs.getById({ params: { id: created.id } })
      assert.strictEqual(fetched.prompt, "Add /search")
      assert.strictEqual(fetched.id, created.id)

      const missing = yield* Effect.flip(client.runs.getById({ params: { id: missingId } }))
      assert.isTrue("code" in missing && missing.code === "NOT_FOUND")
      assert.isTrue("error" in missing && missing.error === "not found")

      const all = yield* client.runs.list()
      assert.strictEqual(all.length, 1)
      assert.strictEqual(all[0]?.prompt, "Add /search")
    })
  })

  test.effect("answers an undecodable body with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp)
      const response = yield* postJson(app.handler, "/api/runs", "{not json")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("answers a missing run with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp)
      const response = yield* getJson(app.handler, `/api/runs/${runId}`)

      yield* expectEnvelope(response, 404, {
        error: "not found",
        message: `run '${runId}' not found`,
        code: "NOT_FOUND",
      })
    }),
  )

  test.effect("answers an unknown route with a 404 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp)
      const response = yield* getJson(app.handler, "/api/no-such-route")

      yield* expectEnvelope(response, 404, { error: "not found", code: "NOT_FOUND" })
    }),
  )

  test.effect("answers a bad path param with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
      const response = yield* getJson(app.handler, "/probe/params/not-a-number")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "params did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect("answers a bad query value with a 400 envelope", () =>
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
      const response = yield* getJson(app.handler, "/probe/query?limit=not-a-number")

      yield* expectEnvelope(response, 400, {
        error: "invalid request",
        message: "query did not decode",
        code: "BAD_REQUEST",
      })
    }),
  )

  test.effect(
    "answers an unexpected defect and a response encode failure with a 500 envelope",
    () =>
      Effect.gen(function* () {
        const app = yield* Effect.acquireRelease(Effect.sync(probeApp), releaseApp)
        const defect = yield* getJson(app.handler, "/probe/defect")
        const encodeFailure = yield* getJson(app.handler, "/probe/encode")
        const internal: ApiErrorBody = { error: "internal error", code: "INTERNAL" }

        yield* expectEnvelope(defect, 500, internal)
        yield* expectEnvelope(encodeFailure, 500, internal)
        // The error middleware answers defects itself, so observability still
        // sets the correlation header on a 500.
        assert.isNotNull(defect.headers.get("x-request-id"))
      }),
  )
})

describe("api error mapping", () => {
  it("maps a domain RunNotFound to the 404 envelope", () => {
    expect(toApiError(new RunNotFound({ id: runId }))).toEqual({
      error: "not found",
      message: `run '${runId}' not found`,
      code: "NOT_FOUND",
    })
  })

  it("builds the shared 400 body from a decode slot", () => {
    expect(invalidRequest("payload did not decode")).toEqual({
      error: "invalid request",
      message: "payload did not decode",
      code: "BAD_REQUEST",
    })
  })

  it("declares the runs 404 error as the contract envelope", () => {
    const body = toApiError(new RunNotFound({ id: runId }))

    expect(Schema.encodeSync(NotFoundEnvelope)(body)).toEqual({
      error: "not found",
      message: `run '${runId}' not found`,
      code: "NOT_FOUND",
    })
  })
})

/** Coverage visibility (T5.1b-1 CI Sych): the service-level variants of these
 *  CAS and typed-error-mapping checks live in `runs-service.test.ts`; the
 *  assertions below are intentionally kept in THIS visible route/API suite too,
 *  so a reviewer can see the checks without relying on the moved file. */
describe("CAS + typed error mapping (visible equivalence)", () => {
  it("maps storage failures to defects (500 path)", () => {
    const storageEffect = storage(Effect.fail(new UnexpectedSqlError({ message: "boom" })))
    const exit = Effect.runSyncExit(storageEffect)

    expect(Exit.isFailure(exit)).toBe(true)
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true)
  })

  const id = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

  it("maps a forbidden transition and a stale write to 409 bodies", () => {
    expect(
      toTransitionError({ id, status: "cancelled", event: "cancel", reason: "forbidden" }),
    ).toEqual({
      error: "conflict",
      message: `run '${id}' cannot cancel from status 'cancelled'`,
      code: "CONFLICT",
    })
    expect(
      toTransitionError({ id, status: "waiting", event: "cancel", reason: "timestamp" }).message,
    ).toContain("backwards in time")
  })
})

layer(TestLayer)("CAS (visible equivalence)", (test) => {
  const casId = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000000")

  test.effect("the expected state writes once, then loses; an orphan id loses", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const t0 = DateTime.makeUnsafe("2033-02-01T00:00:00.000Z")
      const t1 = DateTime.makeUnsafe("2033-02-01T00:01:00.000Z")
      const run = newRun("cas", { now: t0 })
      const cancelled = yield* transitionRun(run, "cancel", t1)

      yield* repository.insert(run)

      assert.isTrue(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )
      assert.isFalse(
        yield* repository.update(cancelled, { status: run.status, updatedAt: run.updatedAt }),
      )

      const orphan = new Run({
        id: casId,
        prompt: run.prompt,
        status: run.status,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })

      assert.isFalse(
        yield* repository.update(orphan, { status: orphan.status, updatedAt: run.updatedAt }),
      )
    }),
  )
})
