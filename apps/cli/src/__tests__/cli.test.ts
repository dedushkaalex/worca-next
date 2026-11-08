import { assert, layer } from "@effect/vitest"
import {
  Array as EffectArray,
  Console,
  Effect,
  FileSystem,
  Layer,
  Path,
  Ref,
  Stdio,
  Terminal,
} from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { ChildProcessSpawner } from "effect/process"
import { TestConsole } from "effect/testing"
import { rootCommand } from "../command.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import { runCli } from "../run.ts"
import { CLI_VERSION } from "../version.ts"

const FileSystemLayer = FileSystem.layerNoop({})
const PathLayer = Path.layer
const StdioLayer = Stdio.layerTest({})

const TerminalLayer = Layer.succeed(
  Terminal.Terminal,
  Terminal.make({
    columns: Effect.succeed(80),
    rows: Effect.succeed(24),
    size: Effect.die("unused"),
    readInput: Effect.die("unused"),
    readLine: Effect.die("unused"),
    display: () => Effect.void,
  }),
)

const ChildProcessLayer = Layer.succeed(
  ChildProcessSpawner.ChildProcessSpawner,
  ChildProcessSpawner.make(() => Effect.die("unused")),
)

const TestEnv = Layer.mergeAll(
  FileSystemLayer,
  PathLayer,
  StdioLayer,
  TerminalLayer,
  ChildProcessLayer,
)

interface Route {
  readonly status: number
  readonly body: unknown
}

type Routes = Readonly<Record<string, Route>>

const emptyRoutes: Routes = {}

const unreachable = (
  request: HttpClientRequest.HttpClientRequest,
): HttpClientError.HttpClientError =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request,
      description: "connection refused (mock)",
    }),
  })

const responseFor = (
  request: HttpClientRequest.HttpClientRequest,
  route: Route,
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(route.body), {
      status: route.status,
      headers: { "content-type": "application/json" },
    }),
  )

/** Run the real command tree against a mocked `HttpClient` (never the network).
 *  The console is a fresh `TestConsole` per run, so captured output never leaks
 *  between cases. */
const runCase = (args: ReadonlyArray<string>, routes: Routes = emptyRoutes) =>
  Effect.gen(function* () {
    const requests = yield* Ref.make<ReadonlyArray<string>>([])
    const client = HttpClient.make((request, url) =>
      Effect.gen(function* () {
        yield* Ref.update(requests, EffectArray.append(url.toString()))

        const route = routes[url.pathname]

        return route === undefined ? yield* unreachable(request) : responseFor(request, route)
      }),
    )
    const testConsole = yield* TestConsole.make

    const run = runCli(rootCommand, args).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.provideService(Console.Console, testConsole),
    )
    const code = yield* run
    const stdout = (yield* testConsole.logLines).filter(
      (line): line is string => typeof line === "string",
    )
    const stderr = (yield* testConsole.errorLines).filter(
      (line): line is string => typeof line === "string",
    )

    return {
      code,
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
      requests: yield* Ref.get(requests),
    }
  })

const parsedJson = (stdout: string): unknown => JSON.parse(stdout)

const HEALTH: Route = { status: 200, body: { ok: true, service: "worca-next" } }
const IDENTITY: Route = {
  status: 200,
  body: { instanceId: "instance-0001", service: "worca-next", version: "0.0.0" },
}

const withEnv = <A, E, R>(value: string, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.env["WORCA_API_URL"]
      process.env["WORCA_API_URL"] = value

      return previous
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) {
          delete process.env["WORCA_API_URL"]
          return
        }

        process.env["WORCA_API_URL"] = previous
      }),
  )

layer(TestEnv)("worca CLI skeleton", (it) => {
  it.effect("prints the version from the package manifest", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["--version"])

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.include(result.stdout, CLI_VERSION)
      assert.deepStrictEqual(result.requests, [])
    }),
  )

  it.effect("`version --json` prints exactly one JSON document", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["version", "--json"])

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), {
        name: "worca",
        version: CLI_VERSION,
      })
      assert.strictEqual(result.stdout.split("\n").length, 1)
    }),
  )

  it.effect("accepts --json before the subcommand as well", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["--json", "version"])

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), {
        name: "worca",
        version: CLI_VERSION,
      })
    }),
  )

  it.effect("`--help` and `help` print the generated help and exit 0", () =>
    Effect.gen(function* () {
      const flagHelp = yield* runCase(["--help"])

      assert.strictEqual(flagHelp.code, EXIT_CODES.success)
      assert.include(flagHelp.stdout, "USAGE")
      assert.include(flagHelp.stdout, "health")

      const commandHelp = yield* runCase(["help"])

      assert.strictEqual(commandHelp.code, EXIT_CODES.success)
      assert.include(commandHelp.stdout, "USAGE")
      assert.deepStrictEqual(commandHelp.requests, [])
    }),
  )

  it.effect("health calls GET /api/health on the default URL and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], { "/api/health": HEALTH })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.strictEqual(result.stdout, "ok worca-next at http://127.0.0.1:4317")
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/health"])
    }),
  )

  it.effect("`health --json` prints the contract DTO unchanged", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health", "--json"], { "/api/health": HEALTH })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), { ok: true, service: "worca-next" })
      assert.strictEqual(result.stdout.split("\n").length, 1)
    }),
  )

  it.effect("--api-url overrides the default and wins over WORCA_API_URL", () =>
    Effect.gen(function* () {
      const result = yield* withEnv(
        "http://127.0.0.1:7777",
        runCase(["health", "--api-url", "http://127.0.0.1:9999"], {
          "/api/health": HEALTH,
        }),
      )

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:9999/api/health"])
    }),
  )

  it.effect("WORCA_API_URL is used when no flag is given", () =>
    Effect.gen(function* () {
      const result = yield* withEnv(
        "http://127.0.0.1:7777/",
        runCase(["health"], { "/api/health": HEALTH }),
      )

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:7777/api/health"])
    }),
  )

  it.effect("unreachable server exits 1 with the frozen actionable message", () =>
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

  it.effect("an invalid --api-url is a usage error BEFORE any request", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health", "--api-url", "not-a-url"], {
        "/api/health": HEALTH,
      })

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.deepStrictEqual(result.requests, [])
      assert.include(result.stderr, "--api-url must be an absolute http(s) URL")
    }),
  )

  it.effect("an invalid WORCA_API_URL is a usage error BEFORE any request", () =>
    Effect.gen(function* () {
      const result = yield* withEnv("ftp://nope", runCase(["health"], { "/api/health": HEALTH }))

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.deepStrictEqual(result.requests, [])
      assert.include(result.stderr, "WORCA_API_URL must be an absolute http(s) URL")
    }),
  )

  it.effect("an unknown flag is a usage error (2) and makes no request", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["--bogus"])

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.deepStrictEqual(result.requests, [])
      assert.include(result.stderr, "Unrecognized flag: --bogus")
      assert.include(result.stdout, "USAGE")
    }),
  )

  it.effect("no command is a usage error (2)", () =>
    Effect.gen(function* () {
      const result = yield* runCase([])

      assert.strictEqual(result.code, EXIT_CODES.usage)
      assert.strictEqual(result.stderr, "worca: no command given (see: worca help)")
    }),
  )

  it.effect("a non-2xx health response exits 1", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], {
        "/api/health": { status: 503, body: { error: "unavailable" } },
      })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, "returned HTTP 503")
    }),
  )

  it.effect("a contract-violating health body exits 1", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["health"], { "/api/health": { status: 200, body: {} } })

      assert.strictEqual(result.code, EXIT_CODES.failure)
      assert.include(result.stderr, "unexpected response body")
    }),
  )

  it.effect("identity prints the contract DTO unchanged in --json mode", () =>
    Effect.gen(function* () {
      const result = yield* runCase(["identity", "--json"], { "/api/identity": IDENTITY })

      assert.strictEqual(result.code, EXIT_CODES.success)
      assert.deepStrictEqual(parsedJson(result.stdout), {
        instanceId: "instance-0001",
        service: "worca-next",
        version: "0.0.0",
      })
      assert.deepStrictEqual(result.requests, ["http://127.0.0.1:4317/api/identity"])
    }),
  )

  it.effect("the frozen exit-code table is what the skeleton documents", () =>
    Effect.sync(() => {
      assert.deepStrictEqual(EXIT_CODES, {
        success: 0,
        failure: 1,
        usage: 2,
        parked: 3,
        sigint: 130,
        sigterm: 143,
      })
    }),
  )
})
