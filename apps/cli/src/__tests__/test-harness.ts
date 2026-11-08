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
import { CliConfig, CliOutput, GlobalFlag } from "effect/cli"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { ChildProcessSpawner } from "effect/process"
import { TestConsole } from "effect/testing"
import type { CliEnvironmentValue } from "../api-url.ts"
import { rootCommand } from "../command.ts"
import { CliEnvironment } from "../environment.ts"
import { CliPresenter } from "../presenter.ts"
import { runCli } from "../run.ts"

const FileSystemLayer = FileSystem.layerNoop({})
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

/** The CLI runner environment + the production presenter/config, so tests assert
 *  the shipped output policy (help to stdout, usage hints to stderr). */
export const TestEnv = Layer.mergeAll(
  FileSystemLayer,
  Path.layer,
  StdioLayer,
  TerminalLayer,
  ChildProcessLayer,
  CliConfig.layer({ builtIns: [GlobalFlag.Help] }),
  CliOutput.layerPresenter(CliPresenter),
)

export interface Route {
  readonly status: number
  readonly body: unknown
}

export type Routes = Readonly<Record<string, Route>>

export interface CaseOptions {
  readonly env?: CliEnvironmentValue
  /** Paths whose mock request never answers (timeout test). */
  readonly hangRoutes?: ReadonlyArray<string>
  /** Leave `requestTimeoutMillis` unset so commands use the production default. */
  readonly defaultTimeout?: boolean
}

export const emptyRoutes: Routes = {}

export const unreachable = (
  request: HttpClientRequest.HttpClientRequest,
): HttpClientError.HttpClientError =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request,
      description: "connection refused (mock)",
    }),
  })

export const responseFor = (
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

export const TEST_TIMEOUT_MILLIS = 20
/** Run the real command tree against a mocked `HttpClient` (never the network). */
export const runCase = (
  args: ReadonlyArray<string>,
  routes: Routes = emptyRoutes,
  options: CaseOptions = {},
) =>
  Effect.gen(function* () {
    const requests = yield* Ref.make<ReadonlyArray<string>>([])
    const hangs = new Set(options.hangRoutes ?? [])
    const client = HttpClient.make((request, url) =>
      Effect.gen(function* () {
        yield* Ref.update(requests, EffectArray.append(url.toString()))

        if (hangs.has(url.pathname)) {
          return yield* Effect.never
        }

        const route = routes[url.pathname]

        return route === undefined ? yield* unreachable(request) : responseFor(request, route)
      }),
    )
    const testConsole = yield* TestConsole.make

    const code = yield* runCli(rootCommand, args).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.provideService(Console.Console, testConsole),
      Effect.provideService(CliEnvironment, {
        ...(options.defaultTimeout === true ? {} : { requestTimeoutMillis: TEST_TIMEOUT_MILLIS }),
        ...options.env,
      }),
    )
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

export const parsedJson = (stdout: string): unknown => JSON.parse(stdout)

export const HEALTH: Route = { status: 200, body: { ok: true, service: "worca-next" } }
export const IDENTITY: Route = {
  status: 200,
  body: { instanceId: "instance-0001", service: "worca-next", version: "0.0.0" },
}
