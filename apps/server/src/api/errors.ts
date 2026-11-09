import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  API_ERROR_STATUS_BY_CODE,
  ApiErrorEnvelope,
  OPAQUE_ID_RULE,
  PROJECT_CONTROL_RE,
  type GraphIssue,
  type WorkflowId,
  type WorkflowIssuesBody,
  apiError,
  type ApiErrorBody,
  type ApiErrorBodyWithCode,
  type ApiErrorCode,
  type ApiErrorStatus,
  type InvalidProjectNameError,
  type InvalidProjectPathError,
  type ProjectId,
  type RunEvent,
  type RunId,
  type RunNotFound,
  type RunStatus,
} from "@worca-next/contracts"
import { Cause, Clock, Effect, Option, Schema } from "effect"
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiError, HttpApiSchema } from "effect/http-api"
import { RequestId, RequestStartedAt } from "./request-id.ts"

/** One status-annotated envelope schema per documented failure class. The code
 *  is narrowed to the class's literal so an error channel that unions several
 *  envelopes encodes each failure with ITS status (the union picks the member
 *  whose required code matches). */
const envelopeFor = (code: ApiErrorCode) =>
  ApiErrorEnvelope.pipe(
    Schema.fieldsAssign({ code: Schema.Literal(code) }),
    HttpApiSchema.status(API_ERROR_STATUS_BY_CODE[code]),
  )

export const BadRequestEnvelope = envelopeFor(API_ERROR_CODES.badRequest)
export const NotFoundEnvelope = envelopeFor(API_ERROR_CODES.notFound)
export const ConflictEnvelope = envelopeFor(API_ERROR_CODES.conflict)
export const UnprocessableEnvelope = envelopeFor(API_ERROR_CODES.unprocessable)

interface ApiFailure {
  readonly status: ApiErrorStatus
  readonly body: ApiErrorBody
}

/** A 400 from a request decode failure: only the decode slot, never schema internals. */
export const invalidRequest = (message: string): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.badRequest, "invalid request", message)

/** The ONE mapping from a domain failure to the API envelope: RunNotFound → 404. */
export const toApiError = (error: RunNotFound): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.notFound, "not found", `run '${error.id}' not found`)

/** A refused lifecycle transition → 409. The message names only the status,
 *  event and reason class the client can act on, never internal state. */
export const toTransitionError = (input: {
  readonly id: RunId
  readonly status: RunStatus
  readonly event: RunEvent
  readonly reason: "forbidden" | "timestamp"
}): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.conflict,
    "conflict",
    input.reason === "timestamp"
      ? `run '${input.id}' cannot ${input.event}: the transition moves backwards in time`
      : `run '${input.id}' cannot ${input.event} from status '${input.status}'`,
  )

/** The compare-and-set lost to another writer → 409 (retry with fresh state). */
export const staleRunWrite = (id: RunId): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.conflict,
    "conflict",
    `run '${id}' changed while the request was applied — retry`,
  )

/** A request the server understood but will not honour yet → 422. */
export const unprocessable = (message: string): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.unprocessable, "unprocessable", message)

/** A project id that is not in the registry → 404. */
export const projectNotFound = (id: ProjectId): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.notFound, "not found", `project '${id}' not found`)

/** A canonical workspace path already owned by another project (the T2.2 UNIQUE
 *  identity anchor) → 409. The path is the actionable part; no row ids leak. */
export const projectPathConflict = (workspacePath: string): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.conflict,
    "conflict",
    `project for workspace path '${workspacePath}' already exists`,
  )

/** Client-supplied text in an envelope/log line: control/zero-width characters
 *  become `?` and long values are truncated, so a rejected value can never inject
 *  escape sequences or raw control characters into logs or HTTP messages. */
const SAFE_EXCERPT_MAX = 40

const safeExcerpt = (value: string): string => {
  const cleaned = Array.from(value)
    .map((character) => (PROJECT_CONTROL_RE.test(character) ? "?" : character))
    .join("")

  const characters = Array.from(cleaned)

  return characters.length <= SAFE_EXCERPT_MAX
    ? cleaned
    : `${characters.slice(0, SAFE_EXCERPT_MAX).join("")}…`
}

/** A name the domain policy refused → 422; the message carries the exact policy
 *  reason (`empty`, `too-long`, `path-separator`, `control-char`) and a sanitized
 *  excerpt of the value. */
export const invalidProjectName = (error: InvalidProjectNameError): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.unprocessable,
    "unprocessable",
    `project name '${safeExcerpt(error.projectName)}' is invalid: ${error.reason}`,
  )

/** A path the domain policy refused → 422; the message carries the exact policy
 *  reason (`not-absolute`, `traversal`, `device-path`, …, see docs/api/PROJECTS.md)
 *  and a sanitized excerpt of the value. */
export const invalidProjectPath = (error: InvalidProjectPathError): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.unprocessable,
    "unprocessable",
    `workspace path '${safeExcerpt(error.path)}' is invalid: ${error.reason}`,
  )

const encodeEnvelope = Schema.encodeSync(ApiErrorEnvelope)

/** The one wire path for failures the router answers itself: the contract schema
 *  encodes the body, then the status is applied. HttpApi endpoints share the same
 *  schemas through their error channel. */
const envelopeResponse = (failure: ApiFailure): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(encodeEnvelope(failure.body), { status: failure.status })

/** The envelope's status for its code (producers log before failing). */
export const statusOfErrorCode = (code: ApiErrorCode | undefined): ApiErrorStatus =>
  code === undefined ? API_ERROR_STATUS.badRequest : API_ERROR_STATUS_BY_CODE[code]

/** The 400 body for a malformed `x-request-id` (one builder, used by the
 *  middleware and asserted by the tests). */
export const invalidRequestIdBody = (): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.badRequest, "invalid request", `x-request-id must be ${OPAQUE_ID_RULE}`)

/** URL path without the query string, for access/error logs. */
export const requestPathOf = (url: string): string => url.split("?")[0] ?? url

/** The ONE error log event: status, code and route only — never the cause,
 *  payload or a stack. Called by the router middleware and by typed endpoint
 *  producers whose envelope is built by HttpApi rather than the middleware. */
export const logApiFailure = (failure: { readonly status: number; readonly body: ApiErrorBody }) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const requestId = yield* Effect.serviceOption(RequestId)
    const startedAt = yield* Effect.serviceOption(RequestStartedAt)

    const durationMs = Option.isSome(startedAt)
      ? (yield* Clock.currentTimeMillis) - startedAt.value
      : 0

    yield* Effect.logWarning("http.error").pipe(
      Effect.annotateLogs({
        method: request.method,
        path: requestPathOf(request.url),
        status: failure.status,
        durationMs,
        // The envelope code when it has one; a code-less body logs no code.
        ...(failure.body.code === undefined ? {} : { errorCode: failure.body.code }),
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

/** Whether a cause carries a failure/defect we answer with an envelope.
 *  Interrupt-only causes (client aborts) stay unhandled and propagate. */
const isAnswerableCause = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.some((reason) => Cause.isDieReason(reason) || Cause.isFailReason(reason))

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
    const failure = classifyCause(cause) ?? {
      status: API_ERROR_STATUS.internal,
      body: apiError(API_ERROR_CODES.internal, "internal error"),
    }

    yield* logApiFailure(failure)

    return envelopeResponse(failure)
  })

/** Global router middleware: runs before the server turns a failure into a response. */
const envelopeMiddleware = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) => Effect.catchCauseIf(app, isAnswerableCause, respondFailure)

export const ApiErrorMiddleware = HttpRouter.middleware(envelopeMiddleware, { global: true })

/** A workflow id that is not in the registry → 404. */
export const workflowNotFound = (id: WorkflowId): ApiErrorBodyWithCode =>
  apiError(API_ERROR_CODES.notFound, "not found", `workflow '${id}' not found`)

/** A workflow name already used inside its project → 409. */
export const workflowNameConflict = (
  projectId: string,
  workflowName: string,
): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.conflict,
    "conflict",
    `workflow '${workflowName}' already exists in project '${projectId}'`,
  )

/** The PATCH CAS precondition no longer matches the stored row → 409. */
export const workflowStale = (id: WorkflowId): ApiErrorBodyWithCode =>
  apiError(
    API_ERROR_CODES.conflict,
    "conflict",
    `workflow '${id}' changed while the request was applied — retry`,
  )

/** An invalid graph → 422 with the structured validator issues (T1.8 envelope
 *  plus `issues`; never a stack or schema internals). */
export const workflowGraphInvalid = (issues: ReadonlyArray<GraphIssue>): WorkflowIssuesBody => ({
  error: "unprocessable",
  code: "UNPROCESSABLE",
  message: "workflow graph is invalid",
  issues: [...issues],
})

/** The one rejection for the issues envelope: logs a single `http.error`, then
 *  fails with the 422-annotated body. */
export const rejectWorkflowIssues = (
  body: WorkflowIssuesBody,
): Effect.Effect<never, WorkflowIssuesBody, HttpServerRequest.HttpServerRequest> =>
  logApiFailure({ status: API_ERROR_STATUS.unprocessable, body }).pipe(
    Effect.flatMap(() => Effect.fail(body)),
  )
