import { ApiErrorEnvelope, RunStatusSchema } from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { guardrailsFor, resetGuardrails } from "../guardrail-registry.ts"
import { postJson, releaseApp, runsTestApp } from "./support.ts"

const RawRunSchema = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  status: RunStatusSchema,
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

const decodeRun = Schema.decodeUnknownSync(Schema.fromJsonString(RawRunSchema))
const decodeEnvelope = Schema.decodeUnknownSync(Schema.fromJsonString(ApiErrorEnvelope))

const scopedApp = Effect.scoped(Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp))

const createRun = (handler: (request: Request) => Promise<Response>, body: unknown) =>
  postJson(handler, "/api/runs", body)

const decodedBody = <A>(response: Response, decode: (text: string) => A): Effect.Effect<A> =>
  Effect.map(
    Effect.promise(() => response.text()),
    decode,
  )

describe("guardrails on create (T5.3)", () => {
  it.effect("accepts a guardrail set, persists it for the run and defaults to unset", () =>
    Effect.gen(function* () {
      resetGuardrails()

      const app = yield* scopedApp
      const strict = yield* createRun(app.handler, { prompt: "Guarded", guardrails: "strict" })

      assert.strictEqual(strict.status, 201)

      const created = yield* decodedBody(strict, decodeRun)

      assert.strictEqual(guardrailsFor(created.id), "strict")

      const plain = yield* createRun(app.handler, { prompt: "Plain" })
      const unguarded = yield* decodedBody(plain, decodeRun)

      assert.isUndefined(guardrailsFor(unguarded.id))
      resetGuardrails()
    }),
  )

  it.effect("refuses an unknown guardrail value with 400", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* createRun(app.handler, { prompt: "Bad", guardrails: "yolo" })
      const envelope = yield* decodedBody(response, decodeEnvelope)

      assert.strictEqual(response.status, 400)
      assert.strictEqual(envelope.code, "BAD_REQUEST")
    }),
  )
})
