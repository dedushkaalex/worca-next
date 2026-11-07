import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  ApiErrorEnvelope,
  type ApiErrorBody,
  type RunNotFound,
} from "@worca-next/contracts"
import { Cause, Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { HttpApiError, HttpApiSchema } from "effect/http-api"

/** One status-annotated envelope schema per documented failure class. */
export const BadRequestEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.badRequest),
)
export const ForbiddenEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.forbidden),
)
export const NotFoundEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.notFound),
)
export const ConflictEnvelope = ApiErrorEnvelope.pipe(
  HttpApiSchema.status(API_ERROR_STATUS.conflict),
)

/** Envelope bodies: `error` is the human sentence, `code` the stable machine code. */
export const invalidRequest = (message: string): ApiErrorBody => ({
  error: "invalid request",
  message,
  code: API_ERROR_CODES.badRequest,
})

export const forbidden = (message: string): ApiErrorBody => ({
  error: "forbidden",
  message,
  code: API_ERROR_CODES.forbidden,
})

export const notFound = (message: string): ApiErrorBody => ({
  error: "not found",
  message,
  code: API_ERROR_CODES.notFound,
})

export const conflict = (message: string): ApiErrorBody => ({
  error: "conflict",
  message,
  code: API_ERROR_CODES.conflict,
})

/** The ONE mapping from a domain failure to the API envelope. */
export const toApiError = (error: RunNotFound): ApiErrorBody =>
  notFound(`run '${error.id}' not found`)

/** Response-side schema failures are defects (500); only request decoding maps to 400. */
const isRequestFailure = (error: HttpApiError.HttpApiSchemaError): boolean =>
  error.kind !== "Body" && error.kind !== "ResponseHeaders"

const schemaErrorOf = (
  cause: Cause.Cause<unknown>,
): HttpApiError.HttpApiSchemaError | undefined => {
  for (const reason of cause.reasons) {
    if (Cause.isDieReason(reason) && HttpApiError.HttpApiSchemaError.is(reason.defect)) {
      return reason.defect
    }
  }

  return undefined
}

const badRequestResponse = (
  schemaError: HttpApiError.HttpApiSchemaError,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(
    invalidRequest(`${schemaError.kind.toLowerCase()} did not decode`),
    { status: API_ERROR_STATUS.badRequest },
  )

const isRequestDecodeFailure = (cause: Cause.Cause<unknown>): boolean => {
  const schemaError = schemaErrorOf(cause)

  return schemaError !== undefined && isRequestFailure(schemaError)
}

const requestDecodeResponse = (
  cause: Cause.Cause<unknown>,
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  const schemaError = schemaErrorOf(cause)

  return schemaError === undefined
    ? Effect.die(cause)
    : Effect.succeed(badRequestResponse(schemaError))
}

/** The HTTP API runtime dies on request decoding; answer those with the envelope
 *  instead of its default empty 400, so every 400 response shares one shape.
 *  Global router middleware runs before the server turns a failure into a response. */
const envelopeMiddleware = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.catchCauseIf(app, isRequestDecodeFailure, requestDecodeResponse)

export const ApiErrorMiddleware = HttpRouter.middleware(envelopeMiddleware, { global: true })
