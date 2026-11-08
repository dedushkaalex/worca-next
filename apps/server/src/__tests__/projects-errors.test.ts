import { ProjectsRepository } from "@worca-next/db"
import { assert, it } from "@effect/vitest"
import { Effect, Layer, Schema, type Scope } from "effect"
import { postJson, projectsTestApp, releaseApp } from "./support.ts"

const EnvelopeStruct = Schema.Struct({
  error: Schema.String,
  message: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
})
const EnvelopeJson = Schema.fromJsonString(EnvelopeStruct)
const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeJson)

type RawEnvelope = typeof EnvelopeJson.Type

const scopedAppOf = (
  factory: () => ReturnType<typeof projectsTestApp>,
): Effect.Effect<ReturnType<typeof projectsTestApp>, never, Scope.Scope> =>
  Effect.scoped(Effect.acquireRelease(Effect.sync(factory), releaseApp))

const app = scopedAppOf(projectsTestApp)

const envelopeOf = (response: Response): Effect.Effect<RawEnvelope> =>
  Effect.promise(async () => decodeEnvelope(await response.text()))

const failingRepository = Layer.succeed(
  ProjectsRepository,
  ProjectsRepository.of({
    insert: () => Effect.die("storage boom"),
    findById: () => Effect.die("storage boom"),
    list: Effect.die("storage boom"),
    delete: () => Effect.die("storage boom"),
  }),
)

it.effect("wire-level invalid bodies are 400 BAD_REQUEST before the policy runs", () =>
  Effect.gen(function* () {
    const server = yield* app
    const cases = [
      { name: "", workspacePath: "/work/empty-name" },
      { name: "a".repeat(81), workspacePath: "/work/too-long-name" },
      { name: "Empty path", workspacePath: "" },
      { name: "Too long path", workspacePath: `/${"a".repeat(4096)}` },
    ]

    for (const body of cases) {
      const response = yield* postJson(server.handler, "/api/projects", body)

      assert.strictEqual(response.status, 400)
      assert.deepStrictEqual(yield* envelopeOf(response), {
        error: "invalid request",
        message: "payload did not decode",
        code: "BAD_REQUEST",
      })
      assert.isNotNull(response.headers.get("x-request-id"))
    }
  }),
)

it.effect("a 422 envelope carries the exact reason and a sanitized excerpt", () =>
  Effect.gen(function* () {
    const server = yield* app
    const response = yield* postJson(server.handler, "/api/projects", {
      name: "bad\u0007name",
      workspacePath: "/work/control",
    })

    assert.strictEqual(response.status, 422)
    assert.deepStrictEqual(yield* envelopeOf(response), {
      error: "unprocessable",
      message: "project name 'bad?name' is invalid: control-char",
      code: "UNPROCESSABLE",
    })
  }),
)

it.effect("a storage defect is a 500 with the bare INTERNAL envelope", () =>
  Effect.gen(function* () {
    const server = yield* scopedAppOf(() => projectsTestApp(failingRepository))
    const response = yield* postJson(server.handler, "/api/projects", {
      name: "Failure",
      workspacePath: "/work/failure",
    })
    const text = yield* Effect.promise(() => response.text())

    assert.strictEqual(response.status, 500)
    assert.deepStrictEqual(decodeEnvelope(text), { error: "internal error", code: "INTERNAL" })
    assert.notInclude(text, "boom")
    assert.isNotNull(response.headers.get("x-request-id"))
  }),
)
