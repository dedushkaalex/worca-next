import {
  InstanceIdentitySchema,
  OPAQUE_ID_PATTERN,
  OPAQUE_ID_RULE,
  RunIdSchema,
} from "@worca-next/contracts"
import { ArtifactsRepository, ProjectsRepository, RunsRepository } from "@worca-next/db"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Logger, Schema } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { isValidRequestId, REQUEST_ID_HEADER, resolveRequestId } from "../api/request-id.ts"
import { Api } from "../api/index.ts"
import { ProjectsHandlers, RunsHandlers, SystemHandlers } from "../handlers.ts"
import { InstanceIdentityLive, makeIdentity } from "../identity.ts"
import { ApiFoundationLayer } from "../server.ts"
import {
  captureLogger,
  executionTestLayer,
  outboxTestLayer,
  worktreeTestLayer,
  preflightTestLayer,
  errorLogs,
  getJson,
  makeWebApp,
  releaseApp,
  requestLogs,
  type CapturedLog,
  workflowsMemoryRuntime,
  agentRegistryMemory,
  artifactStoreMemory,
  stepsMemoryRuntime,
  guardrailTestLayer,
} from "./support.ts"

const ApiClient = HttpApiTest.groups(Api, ["system", "runs"])

const foundationLayer = (logger: Logger.Logger<unknown, void>) =>
  ApiFoundationLayer.pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(executionTestLayer()),
    Layer.provide(guardrailTestLayer),
    Layer.provide(preflightTestLayer()),
    Layer.provide(RunsRepository.layerMemory),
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
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(Logger.layer([logger])),
  )

const loggingWebApp = (entries: CapturedLog[]) => {
  const logger = captureLogger(entries)

  return makeWebApp(foundationLayer(logger), { logs: true })
}

const decodeIdentity = Schema.decodeUnknownSync(InstanceIdentitySchema)

const Execution = executionTestLayer()

const FoundationHandlersLayer = Layer.mergeAll(
  SystemHandlers,
  RunsHandlers,
  ProjectsHandlers,
  HttpServer.layerServices,
).pipe(
  Layer.provide(outboxTestLayer),
  Layer.provide(worktreeTestLayer),
  Layer.provide(Execution),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provide(RunsRepository.layerMemory),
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

layer(FoundationHandlersLayer)("API foundation", (test) => {
  test.effect("serves the instance identity", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const identity = decodeIdentity(yield* client.identity())

      assert.isTrue(OPAQUE_ID_PATTERN.test(identity.instanceId))
      assert.strictEqual(identity.service, "worca-next")
      assert.isNotEmpty(identity.version)
    }),
  )

  test.effect("returns the same instance id across requests", () =>
    Effect.gen(function* () {
      const client = yield* ApiClient
      const first = decodeIdentity(yield* client.identity())
      const second = decodeIdentity(yield* client.identity())

      assert.strictEqual(first.instanceId, second.instanceId)
    }),
  )
})

describe("request ids over the wire", () => {
  it("echoes a valid client id in the response header and in the logs", async () => {
    const entries: CapturedLog[] = []
    const app = loggingWebApp(entries)
    const header = "client-trace-12345678"

    try {
      const response = await Effect.runPromise(
        getJson(app.handler, "/api/health", { [REQUEST_ID_HEADER]: header }),
      )
      const logs = requestLogs(entries)

      expect(response.status).toBe(200)
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe(header)
      expect(logs).toHaveLength(1)
      expect(logs[0]?.annotations).toMatchObject({
        requestId: header,
        method: "GET",
        path: "/api/health",
        status: 200,
      })
      expect(logs[0]?.annotations["durationMs"]).toBeGreaterThanOrEqual(0)
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })

  it("mints an id when the header is absent", async () => {
    const entries: CapturedLog[] = []
    const app = loggingWebApp(entries)

    try {
      const response = await Effect.runPromise(getJson(app.handler, "/api/health"))
      const header = response.headers.get(REQUEST_ID_HEADER)

      expect(header).not.toBeNull()
      expect(isValidRequestId(header ?? "")).toBe(true)
      expect(requestLogs(entries)[0]?.annotations["requestId"]).toBe(header)
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })

  it("rejects a malformed id with the 400 envelope, a fresh trace id and both logs", async () => {
    const entries: CapturedLog[] = []
    const app = loggingWebApp(entries)
    const malformed = "bad id with spaces"

    try {
      const response = await Effect.runPromise(
        getJson(app.handler, "/api/health", { [REQUEST_ID_HEADER]: malformed }),
      )
      const body: unknown = await response.json()
      const header = response.headers.get(REQUEST_ID_HEADER)

      expect(response.status).toBe(400)
      expect(body).toEqual({
        error: "invalid request",
        message: "x-request-id must be 8-128 chars of [A-Za-z0-9._:-]",
        code: "BAD_REQUEST",
      })
      expect(header).not.toBe(malformed)
      expect(isValidRequestId(header ?? "")).toBe(true)

      const access = requestLogs(entries)
      const errors = errorLogs(entries)

      expect(access).toHaveLength(1)
      expect(access[0]?.annotations).toMatchObject({
        requestId: header,
        method: "GET",
        path: "/api/health",
        status: 400,
      })
      expect(errors).toHaveLength(1)
      expect(errors[0]?.annotations).toMatchObject({
        requestId: header,
        status: 400,
        errorCode: "BAD_REQUEST",
      })
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })

  it("keeps the envelope consistent on an error response and logs its code", async () => {
    const entries: CapturedLog[] = []
    const app = loggingWebApp(entries)
    const header = "trace-error-12345678"
    const missing = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

    try {
      const response = await Effect.runPromise(
        getJson(app.handler, `/api/runs/${missing}`, { [REQUEST_ID_HEADER]: header }),
      )
      const body: unknown = await response.json()
      const logs = requestLogs(entries)
      const errors = errorLogs(entries)

      expect(response.status).toBe(404)
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe(header)
      expect(body).toMatchObject({ error: "not found", code: "NOT_FOUND" })
      expect(logs).toHaveLength(1)
      expect(logs[0]?.annotations).toMatchObject({
        requestId: header,
        method: "GET",
        path: `/api/runs/${missing}`,
        status: 404,
      })
      expect(errors).toHaveLength(1)
      expect(errors[0]?.annotations).toMatchObject({
        requestId: header,
        status: 404,
        errorCode: "NOT_FOUND",
      })
      // No internals: only the documented fields, and no cause/payload annotation.
      expect(Object.keys(errors[0]?.annotations ?? {}).toSorted()).toEqual([
        "durationMs",
        "errorCode",
        "method",
        "path",
        "requestId",
        "status",
      ])
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })

  it("does not leak internals on a happy response", async () => {
    const entries: CapturedLog[] = []
    const app = loggingWebApp(entries)

    try {
      const response = await Effect.runPromise(getJson(app.handler, "/api/health"))
      const body: unknown = await response.json()

      expect(response.status).toBe(200)
      expect(body).toEqual({ ok: true, service: "worca-next" })
      expect([...response.headers.keys()].toSorted()).toEqual([
        "content-length",
        "content-type",
        REQUEST_ID_HEADER,
      ])
      expect(requestLogs(entries)).toHaveLength(1)
      expect(errorLogs(entries)).toHaveLength(0)
    } finally {
      await Effect.runPromise(releaseApp(app))
    }
  })
})

describe("request id validation", () => {
  it("accepts the documented grammar at the length bounds", () => {
    expect(OPAQUE_ID_RULE).toBe("8-128 chars of [A-Za-z0-9._:-]")
    expect(isValidRequestId("req-1234")).toBe(true)
    expect(isValidRequestId("a".repeat(128))).toBe(true)
    expect(isValidRequestId("a".repeat(7))).toBe(false)
    expect(isValidRequestId("a".repeat(129))).toBe(false)
    expect(isValidRequestId("has space")).toBe(false)
    expect(isValidRequestId("has/slash")).toBe(false)
    expect(isValidRequestId("line\nbreak")).toBe(false)
    // Character-class edges: only [A-Za-z0-9._:-] is accepted, so a charset edit
    // that widened/escaped the class would fail here (not just in docs).
    for (const rejected of ["abc]def12", "abc[def12", "abc^def12", "abc*def12", "abc\\def12"]) {
      expect(isValidRequestId(rejected)).toBe(false)
    }
    expect(isValidRequestId("abc-def_12.3:4")).toBe(true)
  })

  it("rejects padded ids instead of silently trimming them", () => {
    const padded = " client-trace-12345678 "

    expect(isValidRequestId(padded)).toBe(false)
    expect(resolveRequestId(padded, () => "minted-fallback-0001").kind).toBe("invalid")
    expect(resolveRequestId(" client-trace-12345678", () => "minted-fallback-0001").kind).toBe(
      "invalid",
    )
    expect(resolveRequestId("client-trace-12345678", () => "minted-fallback-0001")).toEqual({
      kind: "accepted",
      id: "client-trace-12345678",
    })
  })

  it("builds identity from the environment and rejects a malformed id", () => {
    const identity = makeIdentity({
      WORCA_INSTANCE_ID: "instance-12345678",
      npm_package_version: "1.2.3",
    })

    expect(identity).toEqual({
      instanceId: "instance-12345678",
      service: "worca-next",
      version: "1.2.3",
    })
    expect(() => makeIdentity({ WORCA_INSTANCE_ID: "bad id" })).toThrow()
  })
})
