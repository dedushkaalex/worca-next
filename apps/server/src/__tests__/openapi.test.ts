import { assert, layer } from "@effect/vitest"
import { ArtifactsRepository, ProjectsRepository, RunsRepository } from "@worca-next/db"
import { Effect, Layer, Option, Schema } from "effect"
import { HttpServer } from "effect/http"
import { OpenApi } from "effect/http-api"
import { Api } from "../api/index.ts"
import { InstanceIdentityLive } from "../identity.ts"
import { ApiFoundationLayer, DocsRoute } from "../server.ts"
import {
  executionTestLayer,
  getJson,
  guardrailTestLayer,
  outboxTestLayer,
  worktreeTestLayer,
  makeWebApp,
  preflightTestLayer,
  runsTestApp,
  workflowsMemoryRuntime,
  agentRegistryMemory,
  artifactStoreMemory,
  stepsMemoryRuntime,
} from "./support.ts"

/** The frozen M1 surface: adding/removing a route updates this list, the
 *  document assertions and `docs/api/OPENAPI.md` together. */
const EXPECTED_OPERATIONS = [
  "get /api/health",
  "get /api/identity",
  "post /api/runs",
  "get /api/runs",
  "get /api/runs/{id}",
  "get /api/runs/{id}/artifacts",
  "get /api/runs/{id}/artifacts/{artifactId}/content",
  "get /api/runs/{id}/steps",
  "post /api/runs/{id}/cancel",
  "post /api/runs/{id}/pause",
  "post /api/runs/{id}/resume",
  "post /api/projects",
  "get /api/projects",
  "get /api/projects/{id}",
  "delete /api/projects/{id}",
  "post /api/projects/{projectId}/workflows",
  "get /api/projects/{projectId}/workflows",
  "get /api/workflows/{id}",
  "patch /api/workflows/{id}",
  "delete /api/workflows/{id}",
  "post /api/workflows/validate",
] as const

const METHODS = ["get", "post", "put", "patch", "delete", "options", "head", "trace"] as const

const spec = OpenApi.fromApi(Api)

const specPaths = () => spec.paths

const jsonOf = (response: Response): Effect.Effect<unknown> => Effect.promise(() => response.json())

const textOf = (response: Response): Effect.Effect<string> => Effect.promise(() => response.text())

const disposeAll = (apps: ReadonlyArray<{ readonly dispose: () => Promise<void> }>) =>
  Effect.promise(() => Promise.all(apps.map((app) => app.dispose()))).pipe(
    Effect.orDie,
    Effect.ignore,
  )

const operationsOf = (
  paths: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): ReadonlyArray<string> =>
  Object.entries(paths)
    .flatMap(([path, item]) =>
      METHODS.filter((method) => item[method] !== undefined).map((method) => `${method} ${path}`),
    )
    .toSorted()

const specOperations = (): ReadonlyArray<string> => operationsOf(specPaths())

const operationIdOf = (operation: unknown): string | undefined => {
  if (typeof operation !== "object" || operation === null) {
    return undefined
  }

  const id = (operation as { readonly operationId?: unknown }).operationId

  return typeof id === "string" ? id : undefined
}

const operationIds = (): ReadonlyArray<string> =>
  Object.values(specPaths())
    .flatMap((item) => METHODS.map((method) => operationIdOf(item[method])))
    .filter((id): id is string => id !== undefined)

const ServedSpec = Schema.Struct({
  openapi: Schema.String,
  paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
})

const assertServedSpec = (served: unknown): void => {
  const decoded = Schema.decodeUnknownOption(ServedSpec)(served)

  assert.isTrue(Option.isSome(decoded))

  if (Option.isNone(decoded)) {
    return
  }

  assert.match(decoded.value.openapi, /^3\.1/u)
  const servedPaths = decoded.value.paths as Readonly<
    Record<string, Readonly<Record<string, unknown>>>
  >

  assert.deepStrictEqual(operationsOf(servedPaths), specOperations())
}

const assertDocsPage = (html: string): void => {
  assert.include(html.toLowerCase(), "scalar")
}

const docsApp = () =>
  Layer.mergeAll(ApiFoundationLayer, DocsRoute).pipe(
    Layer.provide(outboxTestLayer),
    Layer.provide(worktreeTestLayer),
    Layer.provide(executionTestLayer()),
    Layer.provide(guardrailTestLayer),
    Layer.provide(preflightTestLayer()),
    Layer.provide(RunsRepository.layerMemory),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(ProjectsRepository.layerMemory),
    Layer.provide(workflowsMemoryRuntime),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(agentRegistryMemory),
    Layer.provide(stepsMemoryRuntime),
    Layer.provide(artifactStoreMemory),
    Layer.provide(ArtifactsRepository.layerMemory),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
  )

layer(Layer.empty)("openapi contract", (suite) => {
  suite.effect("generated document is OpenAPI 3.1 with the frozen operation set", () =>
    Effect.sync(() => {
      assert.match(spec.openapi, /^3\.1/u)
      assert.strictEqual(spec.info.title, "Worca Next API")
      assert.deepStrictEqual(specOperations(), [...EXPECTED_OPERATIONS].toSorted())
    }),
  )

  suite.effect("every operation has a unique operationId", () =>
    Effect.sync(() => {
      const ids = operationIds()

      assert.isAbove(ids.length, 0)
      assert.strictEqual(new Set(ids).size, ids.length)
    }),
  )

  suite.effect("serves /openapi.json and the Scalar docs page", () =>
    Effect.gen(function* () {
      const app = runsTestApp()
      const docs = makeWebApp(docsApp())

      const specResponse = yield* getJson(app.handler, "/openapi.json")
      const served = yield* jsonOf(specResponse)

      assert.strictEqual(specResponse.status, 200)
      assertServedSpec(served)

      const docsResponse = yield* getJson(docs.handler, "/docs")
      const html = yield* textOf(docsResponse)

      assert.strictEqual(docsResponse.status, 200)
      assertDocsPage(html)

      yield* disposeAll([app, docs])
    }),
  )
})
