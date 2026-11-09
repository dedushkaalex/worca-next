import {
  Array as EffectArray,
  Predicate,
  Console,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Ref,
  Sink,
  Stdio,
  Stream,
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
import { EXIT_CODES } from "../exit-codes.ts"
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

/** One route, or a sequence consumed in order (the last entry repeats) — the
 *  polling tests need an API that changes between `GET /api/runs/:id` calls. */
export type RouteValue = Route | ReadonlyArray<Route>

export type Routes = Readonly<Record<string, RouteValue>>

export interface CaseOptions {
  readonly env?: CliEnvironmentValue
  /** Paths whose mock request never answers (timeout test). */
  readonly hangRoutes?: ReadonlyArray<string>
  /** Leave `requestTimeoutMillis` unset so commands use the production default. */
  readonly defaultTimeout?: boolean
  /** In-memory files for `graph validate`/`run --file` (path → contents). */
  readonly files?: Readonly<Record<string, string>>
  /** Stdin text (`--file -`). */
  readonly stdin?: string
  /** Whether the command sees a TTY (parked-run branch). */
  readonly stdoutIsTerminal?: boolean
  /** Interrupt the command (Ctrl-C simulation) once this path is requested; the
   *  request stays unanswered so the interrupt lands in the intended window. */
  readonly interruptAfterRequest?: string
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

const bumpHits = (path: string, seen: number) => (current: Readonly<Record<string, number>>) => ({
  ...current,
  [path]: seen + 1,
})

const routeNext = (route: ReadonlyArray<Route>, seen: number): Route =>
  route.at(Math.min(seen, route.length - 1)) ?? { status: 500, body: {} }

const missingFile = (path: string) =>
  new PlatformError.PlatformError(
    new PlatformError.BadArgument({
      module: "FileSystem",
      method: "readFileString",
      description: `no fixture at ${path}`,
    }),
  )

const filesService = (files: Readonly<Record<string, string>> | undefined) =>
  FileSystem.makeNoop({
    readFileString: (path: string) => {
      const text = files?.[path]

      return text === undefined ? Effect.fail(missingFile(path)) : Effect.succeed(text)
    },
  })

const stdioService = (input: { readonly stdin?: string; readonly stdoutIsTerminal?: boolean }) =>
  Stdio.make({
    args: Effect.succeed([]),
    stdin:
      input.stdin === undefined ? Stream.empty : Stream.make(new TextEncoder().encode(input.stdin)),
    stdout: () => Sink.drain,
    stderr: () => Sink.drain,
    stdoutIsTerminal: Effect.succeed(input.stdoutIsTerminal ?? false),
  })
const bodyText = (body: unknown): string | undefined =>
  Predicate.hasProperty(body, "text") && typeof body["text"] === "string" ? body["text"] : undefined

/** Run the real command tree against a mocked `HttpClient` (never the network). */
export const runCase = (
  args: ReadonlyArray<string>,
  routes: Routes = emptyRoutes,
  options: CaseOptions = {},
) =>
  Effect.gen(function* () {
    const requests = yield* Ref.make<ReadonlyArray<string>>([])
    const bodies = yield* Ref.make<ReadonlyArray<string | undefined>>([])
    const hits = yield* Ref.make<Readonly<Record<string, number>>>({})
    const hangs = new Set(options.hangRoutes ?? [])
    const interrupt =
      options.interruptAfterRequest === undefined ? undefined : yield* Deferred.make<void>()
    const client = HttpClient.make((request, url) =>
      Effect.gen(function* () {
        yield* Ref.update(requests, EffectArray.append(url.toString()))
        yield* Ref.update(bodies, EffectArray.append(bodyText(request.body)))

        if (interrupt !== undefined && options.interruptAfterRequest === url.pathname) {
          Deferred.doneUnsafe(interrupt, Effect.void)
        }

        if (hangs.has(url.pathname)) {
          return yield* Effect.never
        }

        const route = routes[url.pathname]

        if (route === undefined) {
          return yield* unreachable(request)
        }

        if ("status" in route) {
          return responseFor(request, route)
        }

        const seen = (yield* Ref.get(hits))[url.pathname] ?? 0
        const next = routeNext(route, seen)

        yield* Ref.update(hits, bumpHits(url.pathname, seen))

        return responseFor(request, next)
      }),
    )
    const testConsole = yield* TestConsole.make

    const cli = runCli(rootCommand, args).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
      Effect.provideService(Console.Console, testConsole),
      Effect.provideService(CliEnvironment, {
        ...(options.defaultTimeout === true ? {} : { requestTimeoutMillis: TEST_TIMEOUT_MILLIS }),
        ...options.env,
      }),
      Effect.provideService(FileSystem.FileSystem, filesService(options.files)),
      Effect.provideService(Stdio.Stdio, stdioService(options)),
    )
    const completed =
      interrupt === undefined
        ? Option.some(yield* cli)
        : yield* Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(cli)

            yield* Deferred.await(interrupt)
            yield* Fiber.interrupt(fiber)

            return Option.none<number>()
          })
    const stdout = (yield* testConsole.logLines).filter(
      (line): line is string => typeof line === "string",
    )
    const stderr = (yield* testConsole.errorLines).filter(
      (line): line is string => typeof line === "string",
    )

    return {
      code: Option.getOrElse(completed, () => EXIT_CODES.sigint),
      interrupted: Option.isNone(completed),
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
      requests: yield* Ref.get(requests),
      bodies: yield* Ref.get(bodies),
    }
  })

export const parsedJson = (stdout: string): unknown => JSON.parse(stdout)

export const HEALTH: Route = { status: 200, body: { ok: true, service: "worca-next" } }
export const IDENTITY: Route = {
  status: 200,
  body: { instanceId: "instance-0001", service: "worca-next", version: "0.0.0" },
}
