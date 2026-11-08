import { API_ERROR_CODES, API_ERROR_STATUS, apiError } from "@worca-next/contracts"
import { Clock, Duration, Effect, Option } from "effect"
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { envelopeResponseFor } from "./errors.ts"
import { REQUEST_ID_HEADER, RequestId, resolveRequestId } from "./request-id.ts"

type AccessLog = {
  readonly requestId: string
  readonly method: string
  readonly path: string
  readonly status: number
  readonly durationMs: number
} & Readonly<Record<string, unknown>>

const pathOf = (url: string): string => url.split("?")[0] ?? url

const accessLog = (fields: AccessLog): Effect.Effect<void> =>
  Effect.logInfo("http.request").pipe(Effect.annotateLogs(fields))

const requestIdErrorLog = (
  input: {
    readonly requestId: string
    readonly method: string
    readonly path: string
  } & Readonly<Record<string, unknown>>,
): Effect.Effect<void> =>
  Effect.logWarning("http.error").pipe(
    Effect.annotateLogs({
      ...input,
      status: API_ERROR_STATUS.badRequest,
      errorCode: API_ERROR_CODES.badRequest,
    }),
  )

const invalidRequestId = (input: {
  readonly requestId: string
  readonly method: string
  readonly path: string
  readonly durationMs: number
}): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.gen(function* () {
    const response = envelopeResponseFor(
      API_ERROR_STATUS.badRequest,
      apiError(
        API_ERROR_CODES.badRequest,
        "invalid request",
        "x-request-id must be 8-128 chars of [A-Za-z0-9._:-]",
      ),
    )

    yield* requestIdErrorLog(input)

    // The access-log promise is "one per request", including this rejected one.
    yield* accessLog({
      requestId: input.requestId,
      method: input.method,
      path: input.path,
      status: API_ERROR_STATUS.badRequest,
      durationMs: input.durationMs,
    })

    return HttpServerResponse.setHeader(response, REQUEST_ID_HEADER, input.requestId)
  })

/** Global request observability: resolve/mint `x-request-id`, expose it on the
 *  response, provide it to the request effect, and emit ONE structured access
 *  log with method/path/status/duration. The error middleware (inner) converts
 *  classified failures to envelopes and logs their code, so this outer layer
 *  always sees a response. */
const observe = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const started = yield* Clock.currentTimeMillis
    const header = Option.getOrUndefined(Headers.get(REQUEST_ID_HEADER)(request.headers))
    const resolution = resolveRequestId(header)
    const path = pathOf(request.url)

    if (resolution.kind === "invalid") {
      const durationMs = (yield* Clock.currentTimeMillis) - started

      return yield* invalidRequestId({
        requestId: resolution.id,
        method: request.method,
        path,
        durationMs,
      })
    }

    const [duration, response] = yield* Effect.timed(
      Effect.provideService(app, RequestId, resolution.id),
    )

    yield* accessLog({
      requestId: resolution.id,
      method: request.method,
      path,
      status: response.status,
      durationMs: Duration.toMillis(duration),
    })

    return HttpServerResponse.setHeader(response, REQUEST_ID_HEADER, resolution.id)
  })

export const ObservabilityMiddleware = HttpRouter.middleware(observe, { global: true })
