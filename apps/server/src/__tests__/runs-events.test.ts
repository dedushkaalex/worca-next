import {
  RUN_EVENT_SCHEMA_VERSION,
  RUN_EVENTS_DEFAULT_LIMIT,
  RunEventDtoSchema,
  RunIdSchema,
} from "@worca-next/contracts"
import { RunEventsRepository, RunsRepository } from "@worca-next/db"
import { newRun } from "@worca-next/domain"
import { assert, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Schema } from "effect"
import {
  decodeEnvelope,
  decodeRun,
  getJson,
  jsonOf,
  pollTerminal,
  postJson,
  releaseApp,
  runsTestApp,
} from "./support.ts"

const missingId = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

const EMPTY_ACTIVATIONS = new Map()

/** Raw JSON records, before any schema strips or fills keys. */
const decodeRawEvents = Schema.decodeUnknownSync(
  Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
)

/** The contract decoder clients are promised (occurredAt becomes DateTime.Utc). */
const decodeContractEvents = Schema.decodeUnknownSync(Schema.Array(RunEventDtoSchema))

const decodeContractJson = (text: string) => decodeContractEvents(JSON.parse(text) as unknown)

const decodeRawJson = (text: string) => decodeRawEvents(JSON.parse(text) as unknown)

/** Round-trip through JSON to prove the contract decodes what the server emits. */
const reDecode = (value: unknown) =>
  decodeContractEvents(JSON.parse(JSON.stringify(value)) as unknown)

const scopedApp = Effect.scoped(Effect.acquireRelease(Effect.sync(runsTestApp), releaseApp))

/** A repository that only serves one bare run (no execution/activation data). */
const bareRunRepository = (run: ReturnType<typeof newRun>) =>
  Layer.succeed(
    RunsRepository,
    RunsRepository.of({
      insert: () => Effect.void,
      insertExecution: () => Effect.void,
      findById: (id) => (id === run.id ? Effect.succeedSome(run) : Effect.succeedNone),
      list: Effect.succeed([]),
      update: () => Effect.succeed(false),
      engineOf: () => Effect.succeedSome("mock"),
      listStaleActive: () => Effect.succeed([]),
      activationOf: () => Effect.succeedNone,
      listActivations: Effect.succeed(EMPTY_ACTIVATIONS),
      snapshotOf: () => Effect.succeedNone,
    }),
  )

const createMock = (handler: (request: Request) => Promise<Response>) =>
  Effect.gen(function* () {
    const response = yield* postJson(handler, "/api/runs", { prompt: "Events", mock: true })

    assert.strictEqual(response.status, 201)

    const run = yield* jsonOf(response, decodeRun)

    yield* pollTerminal(handler, run.id)

    return run
  })

it.live("serves the persisted events in ascending order with the wire DTO shape", () =>
  Effect.gen(function* () {
    const app = yield* scopedApp
    const run = yield* createMock(app.handler)
    const response = yield* getJson(app.handler, `/api/runs/${run.id}/events`)

    assert.strictEqual(response.status, 200)

    const text = yield* Effect.promise(() => response.text())
    const events = decodeContractEvents(JSON.parse(text) as unknown)
    const raw = decodeRawJson(text)

    assert.isAbove(events.length, 0)
    assert.deepStrictEqual(
      events.map((event) => event.sequence),
      events.map((_, index) => index),
    )

    const firstRaw = raw[0]

    if (firstRaw === undefined) {
      return yield* Effect.die("expected at least one event")
    }

    assert.notProperty(firstRaw, "schemaVersion")
    assert.deepStrictEqual(Object.keys(firstRaw).toSorted(), [
      "eventId",
      "occurredAt",
      "payload",
      "runId",
      "sequence",
      "type",
    ])
    assert.strictEqual(firstRaw["runId"], run.id)
    assert.deepStrictEqual(firstRaw["payload"], { status: "waiting" })

    const contract = reDecode(events)

    assert.deepStrictEqual(
      contract.map((event) => event.sequence),
      events.map((event) => event.sequence),
    )

    return yield* Effect.void
  }),
)

it.live("pages with the exclusive `after` cursor and a bounded `limit`", () =>
  Effect.gen(function* () {
    const app = yield* scopedApp
    const run = yield* createMock(app.handler)
    const all = yield* jsonOf(
      yield* getJson(app.handler, `/api/runs/${run.id}/events`),
      decodeContractJson,
    )
    const page = yield* jsonOf(
      yield* getJson(app.handler, `/api/runs/${run.id}/events?after=1&limit=1`),
      decodeContractJson,
    )

    assert.strictEqual(page.length, 1)
    assert.strictEqual(page[0]?.sequence, all[2]?.sequence)
    assert.isAtLeast(all.length, 3)
    assert.isAtMost(all.length, RUN_EVENTS_DEFAULT_LIMIT)
    assert.deepStrictEqual(
      all.map((event) => event.sequence),
      all.map((event) => event.sequence).toSorted((left, right) => left - right),
    )
  }),
)

it.live("rejects an invalid cursor/limit with 400 and an unknown run with 404", () =>
  Effect.gen(function* () {
    const app = yield* scopedApp
    const run = yield* createMock(app.handler)
    const badLimit = yield* getJson(app.handler, `/api/runs/${run.id}/events?limit=0`)
    const tooBig = yield* getJson(app.handler, `/api/runs/${run.id}/events?limit=201`)
    const badAfter = yield* getJson(app.handler, `/api/runs/${run.id}/events?after=-1`)
    const unknown = yield* getJson(app.handler, `/api/runs/${missingId}/events`)

    assert.strictEqual(badLimit.status, 400)
    assert.strictEqual(tooBig.status, 400)
    assert.strictEqual(badAfter.status, 400)
    assert.strictEqual(unknown.status, 404)
    assert.strictEqual((yield* jsonOf(unknown, decodeEnvelope)).code, "NOT_FOUND")
  }),
)

it.live("defaults to 50 events per page and maps nodeExecutionId on the wire", () =>
  Effect.gen(function* () {
    const run = newRun("many events", { now: DateTime.makeUnsafe(0) })
    const memory = RunEventsRepository.makeMemory()
    const at = DateTime.makeUnsafe(0)

    for (let index = 0; index < 60; index += 1) {
      yield* memory.service.appendNext({
        eventId: `ev-page-${String(index).padStart(4, "0")}`,
        runId: run.id,
        schemaVersion: RUN_EVENT_SCHEMA_VERSION,
        type: index === 0 ? "step" : "status",
        ...(index === 0 ? { nodeExecutionId: "node-exec-1" } : {}),
        payload: { status: "working" },
        occurredAt: at,
      })
    }

    const app = yield* Effect.scoped(
      Effect.acquireRelease(
        Effect.sync(() => runsTestApp(bareRunRepository(run), undefined, { events: memory.layer })),
        releaseApp,
      ),
    )
    const events = yield* jsonOf(
      yield* getJson(app.handler, `/api/runs/${run.id}/events`),
      decodeContractJson,
    )

    assert.strictEqual(events.length, RUN_EVENTS_DEFAULT_LIMIT)
    assert.strictEqual(events[0]?.type, "step")
    assert.strictEqual(events[0]?.nodeExecutionId, "node-exec-1")
  }),
)

it.live("returns [] for a run that has no events yet (no 404)", () =>
  Effect.gen(function* () {
    const run = newRun("no events", { now: DateTime.makeUnsafe(0) })
    const repository = bareRunRepository(run)
    const app = yield* Effect.scoped(
      Effect.acquireRelease(
        Effect.sync(() => runsTestApp(repository)),
        releaseApp,
      ),
    )
    const response = yield* getJson(app.handler, `/api/runs/${run.id}/events`)

    assert.strictEqual(response.status, 200)

    const text = yield* Effect.promise(() => response.text())

    assert.deepStrictEqual(decodeContractJson(text), [])
  }),
)
