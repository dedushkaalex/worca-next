import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { EXIT_CODES } from "../exit-codes.ts"
import { parsedJson, runCase, TestEnv } from "./test-harness.ts"

const RUN_ID = "3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11"
const OTHER_ID = "9b1c2d3e-4f50-4a6b-8c7d-1e2f3a4b5c6d"
const CREATED = {
  id: RUN_ID,
  prompt: "Add /search",
  status: "waiting",
  createdAt: "2026-11-08T12:00:00.000Z",
  updatedAt: "2026-11-08T12:00:00.000Z",
}
const WORKING = { ...CREATED, status: "working", startedAt: "2026-11-08T12:00:01.000Z" }
const DONE = {
  ...CREATED,
  status: "done",
  startedAt: "2026-11-08T12:00:01.000Z",
  finishedAt: "2026-11-08T12:00:06.000Z",
  updatedAt: "2026-11-08T12:00:06.000Z",
}
const RUNS = [WORKING, { ...CREATED, id: OTHER_ID }]

const runPath = `/api/runs/${RUN_ID}`

layer(TestEnv)("worca runs list", (suite) => {
  suite.effect("prints the human table in the API order", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list"], { "/api/runs": { status: 200, body: RUNS } })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.include(result.stdout, RUN_ID)
      assert.include(result.stdout, OTHER_ID)
      assert.include(result.stdout, "Working")
      assert.isBelow(result.stdout.indexOf(RUN_ID), result.stdout.indexOf(OTHER_ID))
    }),
  )

  suite.effect("--json prints the unfiltered API array", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list", "--json"], {
        "/api/runs": { status: 200, body: RUNS },
      })

      assert.deepStrictEqual(parsedJson(result.stdout), RUNS)
      assert.strictEqual(result.code, EXIT_CODES.success)
    }),
  )

  suite.effect("--status filters case-insensitively and --limit bounds", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list", "--status", "WORKING", "--json"], {
        "/api/runs": { status: 200, body: RUNS },
      })

      assert.deepStrictEqual(parsedJson(result.stdout), [WORKING])

      const limited = yield* runCase(["runs", "list", "--limit", "1", "--json"], {
        "/api/runs": { status: 200, body: RUNS },
      })

      assert.deepStrictEqual(parsedJson(limited.stdout), [WORKING])
    }),
  )

  suite.effect("empty list prints the frozen first-run hint and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list"], { "/api/runs": { status: 200, body: [] } })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, 'No runs yet. Start one with: worca run --prompt "<task>"')
    }),
  )

  suite.effect("empty filtered list names the filter and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list", "--status", "failed"], {
        "/api/runs": { status: 200, body: RUNS },
      })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "No runs match --status failed.")
    }),
  )

  suite.effect("invalid --status/--limit exit 2 without a request", () =>
    Effect.gen(function* () {
      const badStatus = yield* runCase(["runs", "list", "--status", "nope"])
      const badLimit = yield* runCase(["runs", "list", "--limit", "0"])

      assert.strictEqual(badStatus.code, EXIT_CODES.usage)
      assert.include(badStatus.stderr, "waiting, starting, working")
      assert.deepStrictEqual(badStatus.requests, [])
      assert.strictEqual(badLimit.code, EXIT_CODES.usage)
      assert.deepStrictEqual(badLimit.requests, [])
    }),
  )

  suite.effect("server error exits 1 with empty stdout", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "list", "--json"], {
        "/api/runs": { status: 500, body: { error: "boom" } },
      })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.strictEqual(result.stdout, "")
      assert.include(result.stderr, "HTTP 500")
    }),
  )
})

layer(TestEnv)("worca runs show / cancel", (suite) => {
  suite.effect("show prints the DTO and its human detail", () =>
    Effect.gen(function* () {
      const json = yield* runCase(["runs", "show", RUN_ID, "--json"], {
        [runPath]: { status: 200, body: DONE },
      })
      const human = yield* runCase(["runs", "show", RUN_ID], {
        [runPath]: { status: 200, body: DONE },
      })

      assert.deepStrictEqual(parsedJson(json.stdout), DONE)
      assert.include(human.stdout, "Done")
      assert.include(human.stdout, RUN_ID)
      assert.include(human.stdout, "started")
      assert.include(human.stdout, "finished")
    }),
  )

  suite.effect("show 404 names the id and exits 1 with empty stdout", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["runs", "show", RUN_ID, "--json"], {
        [runPath]: { status: 404, body: { error: "not found" } },
      })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.strictEqual(result.stdout, "")
      assert.include(result.stderr, RUN_ID)
    }),
  )

  suite.effect("a non-UUID id is opaque on the wire: 404 is a data miss (exit 1)", () =>
    Effect.gen(function* () {
      const missing = { status: 404, body: { error: "not found" } }
      const shown = yield* runCase(["runs", "show", "not-a-uuid"], {
        "/api/runs/not-a-uuid": missing,
      })

      assert.strictEqual(shown.code, EXIT_CODES.failure)
      assert.include(shown.stderr, "not-a-uuid")
      assert.deepStrictEqual(shown.requests, ["http://127.0.0.1:4317/api/runs/not-a-uuid"])
    }),
  )

  suite.effect("events print the timeline and pass the cursor/limit to the API", () =>
    Effect.gen(function* () {
      const events = [
        {
          eventId: "ev-00000001",
          runId: RUN_ID,
          sequence: 0,
          type: "created",
          occurredAt: "2026-11-08T12:00:00.000Z",
          payload: { status: "waiting" },
        },
        {
          eventId: "ev-00000002",
          runId: RUN_ID,
          sequence: 1,
          type: "started",
          occurredAt: "2026-11-08T12:00:01.000Z",
          payload: { status: "starting" },
        },
      ]
      const human = yield* runCase(["runs", "events", RUN_ID], {
        [`/api/runs/${RUN_ID}/events`]: { status: 200, body: events },
      })
      const json = yield* runCase(
        ["runs", "events", RUN_ID, "--after", "0", "--limit", "20", "--json"],
        {
          [`/api/runs/${RUN_ID}/events`]: { status: 200, body: events },
        },
      )

      assert.strictEqual(human.code, EXIT_CODES.success)
      assert.include(human.stdout, "#0 created ev-00000001")
      assert.include(human.stdout, "#1 started ev-00000002")
      assert.deepStrictEqual(parsedJson(json.stdout), events)
      assert.include(json.requests[0] ?? "", "after=0")
      assert.include(json.requests[0] ?? "", "limit=20")
    }),
  )

  suite.effect("pause/resume print the updated DTO; 409 is exit 1", () =>
    Effect.gen(function* () {
      const paused = { ...DONE, status: "paused" }
      const waiting = { ...CREATED, status: "waiting" }
      const p = yield* runCase(["runs", "pause", RUN_ID, "--json"], {
        [`${runPath}/pause`]: { status: 200, body: paused },
      })
      const r = yield* runCase(["runs", "resume", RUN_ID], {
        [`${runPath}/resume`]: { status: 200, body: waiting },
      })
      const conflict = yield* runCase(["runs", "pause", RUN_ID], {
        [`${runPath}/pause`]: { status: 409, body: { error: "conflict", code: "CONFLICT" } },
      })

      assert.deepStrictEqual(parsedJson(p.stdout), paused)
      assert.strictEqual(p.code, EXIT_CODES.success)
      assert.include(r.stdout, `Run ${RUN_ID} resumed`)
      assert.strictEqual(r.code, EXIT_CODES.success)
      assert.strictEqual(conflict.code, EXIT_CODES.failure)
      assert.include(conflict.stderr, "HTTP 409")
    }),
  )

  suite.effect("cancel 200 prints the cancelled DTO; 409 is exit 1", () =>
    Effect.gen(function* () {
      const cancelled = { ...DONE, status: "cancelled" }
      const ok = yield* runCase(["runs", "cancel", RUN_ID, "--json"], {
        [`${runPath}/cancel`]: { status: 200, body: cancelled },
      })

      assert.deepStrictEqual(parsedJson(ok.stdout), cancelled)
      assert.strictEqual(ok.code, EXIT_CODES.success)

      const conflict = yield* runCase(["runs", "cancel", RUN_ID], {
        [`${runPath}/cancel`]: { status: 409, body: { error: "conflict", code: "CONFLICT" } },
      })

      assert.strictEqual(conflict.code, EXIT_CODES.failure)
      assert.include(conflict.stderr, "HTTP 409")
    }),
  )
})
