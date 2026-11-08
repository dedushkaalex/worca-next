import { API_ERROR_STATUS } from "@worca-next/contracts"
import { Clock, Duration, Effect, Option } from "effect"
import { Headers, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import {
  envelopeResponseFor,
  invalidRequestIdBody,
  logApiFailure,
  requestPathOf,
} from "./errors.ts"
import {
  REQUEST_ID_HEADER,
  RequestId,
  RequestStartedAt,
  type RequestIdValue,
  resolveRequestId,
} from "./request-id.ts"

interface AccessLog {
  readonly requestId: RequestIdValue
  readonly method: string
  readonly path: string
  readonly status: number
  readonly durationMs: number
}

const accessLog = (fields: AccessLog): Effect.Effect<void> =>
  Effect.logInfo("http.request").pipe(Effect.annotateLogs({ ...fields }))

const invalidRequestId = (input: {
  readonly requestId: RequestIdValue
  readonly method: string
  readonly path: string
  readonly durationMs: number
}): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  RequestId | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const body = invalidRequestIdBody()
    const response = envelopeResponseFor(API_ERROR_STATUS.badRequest, body)

    yield* logApiFailure({ status: API_ERROR_STATUS.badRequest, body })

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
    const path = requestPathOf(request.url)

    if (resolution.kind === "invalid") {
      const durationMs = (yield* Clock.currentTimeMillis) - started

      const withRequestId = Effect.provideService(
        invalidRequestId({
          requestId: resolution.id,
          method: request.method,
          path,
          durationMs,
        }),
        RequestId,
        resolution.id,
      )

      return yield* Effect.provideService(withRequestId, RequestStartedAt, started)
    }

    const [duration, response] = yield* Effect.timed(
      Effect.provideService(
        Effect.provideService(app, RequestId, resolution.id),
        RequestStartedAt,
        started,
      ),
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
