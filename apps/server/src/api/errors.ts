import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  ApiErrorEnvelope,
  apiError,
  type ApiErrorBody,
  type ApiErrorStatus,
  type RunNotFound,
} from "@worca-next/contracts"
import { Cause, Effect, Option, Schema } from "effect"
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiError, HttpApiSchema } from "effect/http-api"
import { RequestId } from "./request-id.ts"

/** One status-annotated envelope schema per documented failure class. */
export const BadRequestEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.badRequest),
)
export const NotFoundEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.notFound),
)

interface ApiFailure {
  readonly status: ApiErrorStatus
  readonly body: ApiErrorBody
}

/** A 400 from a request decode failure: only the decode slot, never schema internals. */
export const invalidRequest = (message: string): ApiErrorBody =>
  apiError(API_ERROR_CODES.badRequest, "invalid request", message)

/** The ONE mapping from a domain failure to the API envelope: RunNotFound → 404. */
export const toApiError = (error: RunNotFound): ApiErrorBody =>
  apiError(API_ERROR_CODES.notFound, "not found", `run '${error.id}' not found`)

const encodeEnvelope = Schema.encodeSync(ApiErrorEnvelope)

/** The one wire path for failures the router answers itself: the contract schema
 *  encodes the body, then the status is applied. HttpApi endpoints share the same
 *  schemas through their error channel. */
const envelopeResponse = (failure: ApiFailure): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(encodeEnvelope(failure.body), { status: failure.status })

/** The envelope's status for its code (producers log before failing). */
export const statusOfErrorCode = (code: ApiErrorBody["code"]): ApiErrorStatus => {
  if (code === undefined) {
    return API_ERROR_STATUS.badRequest
  }

  switch (code) {
    case API_ERROR_CODES.badRequest:
      return API_ERROR_STATUS.badRequest
    case API_ERROR_CODES.forbidden:
      return API_ERROR_STATUS.forbidden
    case API_ERROR_CODES.notFound:
      return API_ERROR_STATUS.notFound
    case API_ERROR_CODES.conflict:
      return API_ERROR_STATUS.conflict
    case API_ERROR_CODES.internal:
      return API_ERROR_STATUS.internal
    default:
      return API_ERROR_STATUS.badRequest
  }
}

/** The ONE error log event: status, code and route only — never the cause,
 *  payload or a stack. Called by the router middleware and by typed endpoint
 *  producers whose envelope is built by HttpApi rather than the middleware. */
export const logApiFailure = (failure: { readonly status: number; readonly body: ApiErrorBody }) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const requestId = yield* Effect.serviceOption(RequestId)

    yield* Effect.logWarning("http.error").pipe(
      Effect.annotateLogs({
        method: request.method,
        path: pathOf(request.url),
        status: failure.status,
        errorCode: failure.body.code ?? API_ERROR_CODES.internal,
        ...(Option.isSome(requestId) ? { requestId: requestId.value } : {}),
      }),
    )
  })

/** The one-envelope response builder for middleware that answers before routing
 *  (e.g. an invalid `x-request-id`): contract body + status, no internal text. */
export const envelopeResponseFor = (
  status: ApiErrorStatus,
  body: ApiErrorBody,
): HttpServerResponse.HttpServerResponse => envelopeResponse({ status, body })

const pathOf = (url: string): string => url.split("?")[0] ?? url

/** Request-side decode failures belong to 400; response-side encode failures are defects. */
const isRequestFailure = (error: HttpApiError.HttpApiSchemaError): boolean =>
  error.kind !== "Body" && error.kind !== "ResponseHeaders"

const failureFromDefect = (defect: unknown): ApiFailure => {
  if (HttpApiError.HttpApiSchemaError.is(defect) && isRequestFailure(defect)) {
    return {
      status: API_ERROR_STATUS.badRequest,
      body: invalidRequest(`${defect.kind.toLowerCase()} did not decode`),
    }
  }

  return {
    status: API_ERROR_STATUS.internal,
    body: apiError(API_ERROR_CODES.internal, "internal error"),
  }
}

const failureFromError = (error: unknown): ApiFailure =>
  HttpServerError.isHttpServerError(error) && error.reason instanceof HttpServerError.RouteNotFound
    ? { status: API_ERROR_STATUS.notFound, body: apiError(API_ERROR_CODES.notFound, "not found") }
    : {
        status: API_ERROR_STATUS.internal,
        body: apiError(API_ERROR_CODES.internal, "internal error"),
      }

/** Classify one route failure.
 *
 *  - `HttpApiBuilder` dies with `HttpApiSchemaError` on schema failures
 *    (request-side → 400, response-side → 500);
 *  - the router fails with `HttpServerError` (`RouteNotFound` for an unmatched
 *    path → 404);
 *  - anything else is an unexpected defect → 500 without internal text.
 *
 *  Interrupt-only causes stay unclassified, so client aborts keep propagating. */
const classifyCause = (cause: Cause.Cause<unknown>): ApiFailure | undefined => {
  for (const reason of cause.reasons) {
    if (Cause.isDieReason(reason)) {
      return failureFromDefect(reason.defect)
    }

    if (Cause.isFailReason(reason)) {
      return failureFromError(reason.error)
    }
  }

  return undefined
}

const respondFailure = (
  cause: Cause.Cause<unknown>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const failure = classifyCause(cause)

    // The predicate guarantees a classified failure here; re-die otherwise.
    if (failure === undefined) {
      return yield* Effect.die(cause)
    }

    yield* logApiFailure(failure)

    return envelopeResponse(failure)
  })

/** Global router middleware: runs before the server turns a failure into a response. */
const envelopeMiddleware = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.catchCauseIf(app, (cause) => classifyCause(cause) !== undefined, respondFailure)

export const ApiErrorMiddleware = HttpRouter.middleware(envelopeMiddleware, { global: true })
