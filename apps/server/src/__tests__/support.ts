import { RunsRepository } from "@worca-next/db"
import { Effect, Layer, Logger, References } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { ApiFoundationLayer } from "../server.ts"
import { InstanceIdentityLive } from "../identity.ts"

/** One in-process web app from a router layer (same pipeline as ServerLive,
 *  without a socket). `disableLogger` stays on unless the test asserts logs. */
export const makeWebApp = (
  appLayer: Layer.Layer<never, never, HttpRouter.HttpRouter>,
  options: { readonly logs?: boolean } = {},
): {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
} => HttpRouter.toWebHandler(appLayer, { disableLogger: options.logs !== true })

export const releaseApp = (app: { readonly dispose: () => Promise<void> }): Effect.Effect<void> =>
  Effect.promise(app.dispose)

/** GET with optional request headers (request-id tests). */
export const getJson = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  headers: Record<string, string> = {},
): Effect.Effect<Response> =>
  Effect.promise(() => handler(new Request(`http://localhost${path}`, { headers })))

export interface CapturedLog {
  readonly message: unknown
  readonly level: string
  readonly annotations: Readonly<Record<string, unknown>>
}

/** A logger that records every event's message + log annotations (fields). */
export const captureLogger = (entries: CapturedLog[]): Logger.Logger<unknown, void> =>
  Logger.make<unknown, void>((options) => {
    entries.push({
      message: options.message,
      level: options.logLevel,
      annotations: { ...options.fiber.getRef(References.CurrentLogAnnotations) },
    })
  })

const messageText = (message: unknown): string =>
  Array.isArray(message) ? message.map(String).join(" ") : String(message)

const logsWith = (entries: readonly CapturedLog[], event: string): readonly CapturedLog[] =>
  entries.filter((entry) => messageText(entry.message) === event)

export const requestLogs = (entries: readonly CapturedLog[]): readonly CapturedLog[] =>
  logsWith(entries, "http.request")

export const errorLogs = (entries: readonly CapturedLog[]): readonly CapturedLog[] =>
  logsWith(entries, "http.error")

/** The production API pipeline with the in-memory repository — the one app
 *  every runs route test drives, so HTTP behaviour is asserted end to end. */
export const runsTestApp = (repository: Layer.Layer<RunsRepository> = RunsRepository.layerMemory) =>
  makeWebApp(
    ApiFoundationLayer.pipe(
      Layer.provide(repository),
      Layer.provide(InstanceIdentityLive),
      Layer.provide(HttpServer.layerServices),
    ),
  )

/** The same runs app with a capture logger, for asserting `http.error` events. */
export const runsLoggingTestApp = (
  entries: CapturedLog[],
  repository: Layer.Layer<RunsRepository> = RunsRepository.layerMemory,
) => {
  const loggerLayer = Logger.layer([captureLogger(entries)])
  const appLayer = ApiFoundationLayer.pipe(
    Layer.provide(repository),
    Layer.provide(InstanceIdentityLive),
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(loggerLayer),
  )

  return makeWebApp(appLayer, { logs: true })
}

/** POST a JSON body (raw, so an undecodable payload can be asserted). */
export const postJson = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: unknown,
): Effect.Effect<Response> =>
  Effect.promise(() =>
    handler(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    ),
  )
