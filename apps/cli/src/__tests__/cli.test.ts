import { assert, it, layer } from "@effect/vitest"
import { Effect } from "effect"
import { EXIT_CODES, PRODUCED_EXIT_CODES } from "../exit-codes.ts"
import { DEFAULT_REQUEST_TIMEOUT_MILLIS } from "../http.ts"
import { CLI_NAME, cliVersion } from "../version.ts"
import { HEALTH, IDENTITY, parsedJson, runCase, TestEnv } from "./test-harness.ts"

layer(TestEnv)("worca CLI skeleton", (suite) => {
  suite.effect("`version` and `--version` print the same text version", () =>
    Effect.gen(function* () {
      const version = yield* cliVersion
      const byCommand = yield* runCase(["version"])
      const byFlag = yield* runCase(["--version"])

      assert.strictEqual(byCommand.code, EXIT_CODES.success)
      assert.strictEqual(byFlag.code, EXIT_CODES.success)
      assert.strictEqual(byCommand.stdout, `${CLI_NAME} ${version}`)
      assert.strictEqual(byFlag.stdout, byCommand.stdout)
      assert.deepStrictEqual(byCommand.requests, [])
    }),
  )

  suite.effect("`--version --json` respects --json (one JSON document)", () =>
    Effect.gen(function* () {
      const version = yield* cliVersion
      const result = yield* runCase(["--version", "--json"])

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), { name: CLI_NAME, version })
      assert.strictEqual(result.stdout.split("\n").length, 1)
    }),
  )

  suite.effect("accepts --json before the subcommand as well", () =>
    Effect.gen(function* () {
      const version = yield* cliVersion
      const result = yield* runCase(["--json", "version"])

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), { name: CLI_NAME, version })
      assert.strictEqual(result.stderr, "")
    }),
  )

  suite.effect("an unknown flag is not swallowed by the --version shortcut", () =>
    Effect.gen(function* () {
      const mixed = yield* runCase(["--bogus", "--version"])

      assert.strictEqual(mixed.code, EXIT_CODES.usage)
      assert.strictEqual(mixed.stdout, "")
      assert.include(mixed.stderr, "Unrecognized flag: --bogus")

      const trailing = yield* runCase(["--version", "extra"])

      assert.strictEqual(trailing.code, EXIT_CODES.usage)
      assert.strictEqual(trailing.stdout, "")
    }),
  )

  suite.effect("`--help`, `help` and `health --help` exit 0 with help on stdout", () =>
    Effect.gen(function* () {
      for (const args of [["--help"], ["help"], ["health", "--help"]]) {
        const result = yield* runCase(args)

        assert.strictEqual(result.code, EXIT_CODES.success, args.join(" "))
        assert.include(result.stdout, "USAGE", args.join(" "))
        assert.strictEqual(result.stderr, "", args.join(" "))
      }
    }),
  )

  suite.effect("health calls GET /api/health on the default URL and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], { "/api/health": HEALTH })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "ok worca-next at http://127.0.0.1:4317")
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/health"])
    }),
  )

  suite.effect("uses the production request timeout when the environment omits it", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], { "/api/health": HEALTH }, { defaultTimeout: true })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "ok worca-next at http://127.0.0.1:4317")
      assert.strictEqual(DEFAULT_REQUEST_TIMEOUT_MILLIS, 5000)
    }),
  )

  suite.effect("`health --json` prints the contract DTO unchanged", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health", "--json"], { "/api/health": HEALTH })

      assert.deepStrictEqual(parsedJson(result.stdout), { ok: true, service: "worca-next" })
      assert.strictEqual(result.stdout.split("\n").length, 1)
      assert.strictEqual(result.stderr, "")
    }),
  )

  suite.effect("--api-url overrides the default, wins over env and accepts = form", () =>
    Effect.gen(function* () {
      const explicit = yield* runCase(
        ["health", "--api-url", "http://127.0.0.1:9999"],
        { "/api/health": HEALTH },
        { env: { WORCA_API_URL: "http://127.0.0.1:7777" } },
      )

      assert.deepStrictEqual(explicit.requests, ["http://127.0.0.1:9999/api/health"])

      const equalsForm = yield* runCase(["health", "--api-url=http://127.0.0.1:8888"], {
        "/api/health": HEALTH,
      })

      assert.deepStrictEqual(equalsForm.requests, ["http://127.0.0.1:8888/api/health"])
    }),
  )

  suite.effect("WORCA_API_URL is used when set, with trailing slashes normalized", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["health"],
        { "/api/health": HEALTH },
        {
          env: { WORCA_API_URL: "http://127.0.0.1:7777///" },
        },
      )

      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:7777/api/health"])
    }),
  )

  suite.effect("an empty WORCA_API_URL falls back to the default URL", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["health"],
        { "/api/health": HEALTH },
        {
          env: { WORCA_API_URL: "" },
        },
      )

      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/health"])
    }),
  )

  suite.effect("unreachable server exits 1 with the frozen actionable message", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"])

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.strictEqual(result.stdout, "")
      assert.strictEqual(
        result.stderr,
        "worca: no Worca server at http://127.0.0.1:4317 (start it first, or set WORCA_API_URL, or pass --api-url)",
      )
    }),
  )

  suite.effect("an invalid --api-url is a usage error BEFORE any request", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health", "--api-url", "not-a-url"], {
        "/api/health": HEALTH,
      })

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.deepStrictEqual(result.requests, [])
      assert.include(result.stderr, "must be an absolute http(s) URL")
    }),
  )

  suite.effect("credentials in --api-url are a usage error and never echoed", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health", "--api-url", "http://user:secret@127.0.0.1:4317"], {
        "/api/health": HEALTH,
      })

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.notInclude(result.stderr, "secret")
      assert.notInclude(result.stdout, "secret")
      assert.deepStrictEqual(result.requests, [])
    }),
  )

  suite.effect("an invalid WORCA_API_URL is a usage error BEFORE any request", () =>
    Effect.gen(function* () {
      const result = yield* runCase(
        ["health"],
        { "/api/health": HEALTH },
        {
          env: { WORCA_API_URL: "ftp://nope" },
        },
      )

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.deepStrictEqual(result.requests, [])
      assert.include(result.stderr, "WORCA_API_URL must be an absolute http(s) URL")
    }),
  )

  suite.effect("an unknown flag is a usage error: stderr only, no help on stdout", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["--bogus"])

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.strictEqual(result.stdout, "")
      assert.include(result.stderr, "Unrecognized flag: --bogus")
      assert.include(result.stderr, "see: worca help")
      assert.deepStrictEqual(result.requests, [])
    }),
  )

  suite.effect("--json does not leak usage errors to stdout", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["--json", "--bogus"])

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.strictEqual(result.stdout, "")
      assert.include(result.stderr, "Unrecognized flag: --bogus")
    }),
  )

  suite.effect("no command is a usage error (2)", () =>
    Effect.gen(function* () {
      const result = yield* runCase([])

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.strictEqual(result.stderr, "worca: no command given (see: worca help)")
    }),
  )

  suite.effect("unimplemented commands name the missing ticket and exit 2", () =>
    Effect.gen(function* () {
      const run = yield* runCase(["run"])
      const runs = yield* runCase(["runs"])

      assert.strictEqual(run.code, EXIT_CODES.usage)
      assert.include(run.stderr, "run is not implemented yet (T4.3)")
      assert.strictEqual(runs.code, EXIT_CODES.usage)
      assert.include(runs.stderr, "runs is not implemented yet (T4.2)")
      assert.deepStrictEqual(run.requests, [])
    }),
  )

  suite.effect("a non-2xx health response exits 1", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], {
        "/api/health": { status: 503, body: { error: "unavailable" } },
      })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, "returned HTTP 503")
    }),
  )

  suite.effect("a contract-violating health body exits 1", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], { "/api/health": { status: 200, body: {} } })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, "unexpected response body")
    }),
  )

  suite.effect("identity prints the DTO unchanged in --json and a human line otherwise", () =>
    Effect.gen(function* () {
      const json = yield* runCase(["identity", "--json"], { "/api/identity": IDENTITY })

      assert.deepStrictEqual(parsedJson(json.stdout), {
        instanceId: "instance-0001",
        service: "worca-next",
        version: "0.0.0",
      })

      const human = yield* runCase(["identity"], { "/api/identity": IDENTITY })

      assert.strictEqual(human.stdout, "worca-next 0.0.0 (instance instance-0001)")
      assert.deepStrictEqual(human.requests, ["http://127.0.0.1:4317/api/identity"])
    }),
  )

  suite.effect("the frozen exit-code table is declared, and 0/1/2 are the produced set", () =>
    Effect.sync(() => {
      assert.deepStrictEqual(EXIT_CODES, {
        success: 0,
        failure: 1,
        usage: 2,
        parked: 3,
        sigint: 130,
        sigterm: 143,
      })
      assert.deepStrictEqual(PRODUCED_EXIT_CODES, [0, 1, 2])
    }),
  )
})

it.live("a hung server times out as exit 1 instead of hanging the CLI", () =>
  Effect.gen(function* () {
    const started = Date.now()
    const result = yield* runCase(["health"], {}, { hangRoutes: ["/api/health"] }).pipe(
      // eslint-disable-next-line effecttsgo/strict-effect-provide -- test harness provides the CLI environment for this standalone live-clock case
      Effect.provide(TestEnv),
    )

    assert.strictEqual(result.code, EXIT_CODES.failure)
    assert.include(result.stderr, "no Worca server at")
    assert.isBelow(Date.now() - started, 2000)
  }),
)
