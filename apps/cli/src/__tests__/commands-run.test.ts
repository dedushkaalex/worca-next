import { assert, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { EXIT_CODES } from "../exit-codes.ts"
import type { GuardrailsMode } from "@worca-next/contracts"
import { createInput } from "../commands/run.ts"
import { parsedJson, runCase, TestEnv } from "./test-harness.ts"

const RUN_ID = "3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11"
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
const runPath = `/api/runs/${RUN_ID}`

layer(TestEnv)("worca run", (suite) => {
  const env = { runPollIntervalMillis: 0, runTimeoutMillis: 2_000, runCancelWaitMillis: 100 }

  suite.effect("worca run creates, polls to done and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["run", "--prompt", "Add /search"],
        {
          "/api/runs": { status: 201, body: CREATED },
          [runPath]: [
            { status: 200, body: WORKING },
            { status: 200, body: DONE },
          ],
        },
        { env },
      )

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.include(result.stdout, `Run ${RUN_ID} created`)
      assert.include(result.stdout, "Waiting → Working → Done")
      assert.deepStrictEqual(result.requests, [
        "http://127.0.0.1:4317/api/runs",
        `http://127.0.0.1:4317${runPath}`,
        `http://127.0.0.1:4317${runPath}`,
      ])
    }),
  )

  suite.effect("worca run --json prints only the final RunDto", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["run", "--prompt", "Add /search", "--json", "--mock"],
        {
          "/api/runs": { status: 201, body: CREATED },
          [runPath]: [{ status: 200, body: DONE }],
        },
        { env },
      )

      assert.deepStrictEqual(parsedJson(result.stdout), DONE)
      assert.strictEqual(result.stderr, "")
      assert.strictEqual(result.code, EXIT_CODES.success)
    }),
  )

  suite.effect("worca run maps a failed run to exit 1 and still prints the DTO", () =>
    Effect.gen(function* () {
      const failed = { ...DONE, status: "failed" }
      const result = yield* runCase(
        ["run", "--prompt", "x", "--json"],
        {
          "/api/runs": { status: 201, body: CREATED },
          [runPath]: [{ status: 200, body: failed }],
        },
        { env },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.deepStrictEqual(parsedJson(result.stdout), failed)
    }),
  )

  suite.effect("worca run prints the frozen failure line on a failed human run", () =>
    Effect.gen(function* () {
      const failed = { ...DONE, status: "failed" }
      const result = yield* runCase(
        ["run", "--prompt", "x"],
        {
          "/api/runs": { status: 201, body: CREATED },
          [runPath]: [{ status: 200, body: failed }],
        },
        { env },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, `worca: run ${RUN_ID} failed — see: worca runs show ${RUN_ID}`)
    }),
  )

  suite.effect("the create body carries the selected guardrail set", () =>
    Effect.sync(() => {
      const unset: GuardrailsMode | undefined = undefined

      assert.deepStrictEqual(createInput("x", false, "strict"), {
        prompt: "x",
        guardrails: "strict",
      })
      assert.deepStrictEqual(createInput("x", true, unset), { prompt: "x", mock: true })
    }),
  )

  suite.effect("worca run sends a valid --guardrails value to the API", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["run", "--prompt", "x", "--guardrails", "strict"],
        { "/api/runs": { status: 422, body: { error: "unprocessable", message: "no engine" } } },
        { env },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/runs"])
      assert.deepStrictEqual(JSON.parse(result.bodies[0] ?? "{}"), {
        prompt: "x",
        guardrails: "strict",
      })
    }),
  )

  suite.effect("worca run OMP-unavailable 422 is exit 1 with no polling", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["run", "--prompt", "x"],
        {
          "/api/runs": {
            status: 422,
            body: { error: "unprocessable", message: "OMP engine unavailable: cannot run omp" },
          },
        },
        { env },
      )

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, "OMP engine unavailable")
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/runs"])
    }),
  )

  suite.effect("worca run usage errors exit 2 before any request", () =>
    Effect.gen(function* () {
      const emptyPrompt = yield* runCase(["run", "--prompt", "  "], {}, { env })
      const badEngine = yield* runCase(["run", "--prompt", "x", "--engine", "claude"], {}, { env })
      const noSource = yield* runCase(["run"], {}, { env })
      const badGuardrails = yield* runCase(
        ["run", "--prompt", "x", "--guardrails", "yolo"],
        {},
        { env },
      )

      for (const result of [emptyPrompt, badEngine, noSource, badGuardrails]) {
        assert.strictEqual(result.code, EXIT_CODES.usage)
        assert.deepStrictEqual(result.requests, [])
      }

      assert.include(badEngine.stderr, "not recognised")
      assert.include(badGuardrails.stderr, "permissive, normal, strict")
    }),
  )

  suite.effect("worca run parks to exit 3 (non-interactive) and 0 (TTY)", () =>
    Effect.gen(function* () {
      const parked = { ...CREATED, status: "needs-you", updatedAt: "2026-11-08T12:00:02.000Z" }
      const routes = {
        "/api/runs": { status: 201, body: CREATED },
        [runPath]: [{ status: 200, body: parked }],
      }
      const nonInteractive = yield* runCase(["run", "--prompt", "x", "--json"], routes, { env })
      const interactive = yield* runCase(["run", "--prompt", "x", "--json"], routes, {
        env,
        stdoutIsTerminal: true,
      })

      assert.strictEqual(nonInteractive.code, EXIT_CODES.parked)
      assert.deepStrictEqual(parsedJson(nonInteractive.stdout), parked)
      assert.strictEqual(interactive.code, EXIT_CODES.success)
    }),
  )
})

it.live("worca run times out bounded (exit 1, empty JSON stdout)", () =>
  Effect.gen(function* () {
    const result = yield* runCase(
      ["run", "--prompt", "x", "--json"],
      {
        "/api/runs": { status: 201, body: CREATED },
        [runPath]: [{ status: 200, body: WORKING }],
      },
      { env: { runPollIntervalMillis: 5, runTimeoutMillis: 20, runCancelWaitMillis: 100 } },
    )

    assert.strictEqual(result.code, EXIT_CODES.failure)
    assert.strictEqual(result.stdout, "")
    assert.include(result.stderr, "did not settle within")
  }).pipe(
    // eslint-disable-next-line effecttsgo/strict-effect-provide -- standalone live-clock case; the suite layer covers the rest
    Effect.provide(TestEnv),
  ),
)

it.live("Ctrl-C while POST /api/runs is in flight prints the interrupted-before-create line", () =>
  Effect.gen(function* () {
    const result = yield* runCase(
      ["run", "--prompt", "x"],
      {},
      { hangRoutes: ["/api/runs"], interruptAfterRequest: "/api/runs", defaultTimeout: true },
    )

    assert.isTrue(result.interrupted)
    assert.strictEqual(result.stdout, "")
    assert.include(
      result.stderr,
      "worca: interrupted before the run was created; the outcome is unknown — check: worca runs list",
    )
    assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/runs"])
  }).pipe(
    // eslint-disable-next-line effecttsgo/strict-effect-provide -- standalone live-clock case; the suite layer covers the rest
    Effect.provide(TestEnv),
  ),
)

it.live("Ctrl-C during the watch performs the cancel handshake and prints its frozen lines", () =>
  Effect.gen(function* () {
    const cancelled = { ...DONE, status: "cancelled" }
    const result = yield* runCase(
      ["run", "--prompt", "x"],
      {
        "/api/runs": { status: 201, body: CREATED },
        [runPath]: { status: 200, body: WORKING },
        [`${runPath}/cancel`]: { status: 200, body: cancelled },
      },
      {
        env: { runPollIntervalMillis: 0, runTimeoutMillis: 2_000, runCancelWaitMillis: 100 },
        interruptAfterRequest: runPath,
        defaultTimeout: true,
      },
    )

    assert.isTrue(result.interrupted)
    assert.include(result.stderr, "Cancelling run…")
    assert.include(result.stderr, `worca: run ${RUN_ID} cancelled — see: worca runs show ${RUN_ID}`)
    assert.include(result.requests, `http://127.0.0.1:4317${runPath}/cancel`)
  }).pipe(
    // eslint-disable-next-line effecttsgo/strict-effect-provide -- standalone live-clock case; the suite layer covers the rest
    Effect.provide(TestEnv),
  ),
)
