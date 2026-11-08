import type { ApiErrorBodyWithCode, RunDto } from "@worca-next/contracts"
import { RunsRepository, type MappedSqlError } from "@worca-next/db"
import type { Run } from "@worca-next/domain"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import {
  logApiFailure,
  staleRunWrite,
  statusOfErrorCode,
  toApiError,
  toTransitionError,
  unprocessable,
} from "./api/errors.ts"
import { Api } from "./api/index.ts"
import { cancelRun, createRun, getRun, listRuns } from "./application/runs.ts"
import { identity } from "./identity.ts"

/** The DTO the API publishes: the domain entity minus anything storage-only. */
const toRunDto = (run: Run): RunDto => ({
  id: run.id,
  prompt: run.prompt,
  status: run.status,
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
  ...(run.finishedAt === undefined ? {} : { finishedAt: run.finishedAt }),
})

const sqlDefect = (error: MappedSqlError): Effect.Effect<never> =>
  Effect.logError(error).pipe(Effect.flatMap(() => Effect.die(error)))

/** Every storage failure is a defect (500), never a client-shaped envelope. */
const sqlDefectTags = {
  CheckViolationError: sqlDefect,
  ConnectionFailureError: sqlDefect,
  ForeignKeyViolationError: sqlDefect,
  NotNullViolationError: sqlDefect,
  UnexpectedSqlError: sqlDefect,
  UniqueViolationError: sqlDefect,
} as const

/** The one failure response helper: logs exactly one `http.error`, then fails
 *  with the status-annotated envelope body. */
const reject = (
  body: ApiErrorBodyWithCode,
): Effect.Effect<never, ApiErrorBodyWithCode, HttpServerRequest.HttpServerRequest> =>
  logApiFailure({ status: statusOfErrorCode(body.code), body }).pipe(
    Effect.flatMap(() => Effect.fail(body)),
  )

export const SystemHandlers = HttpApiBuilder.group(
  Api,
  "system",
  Effect.fn(function* (handlers) {
    const instance = yield* identity

    return handlers.handleAll({
      health: () => Effect.succeed({ ok: true as const, service: instance.service }),
      identity: () => Effect.succeed(instance),
    })
  }),
)

export const RunsHandlers = HttpApiBuilder.group(
  Api,
  "runs",
  Effect.fn(function* (handlers) {
    const repository = yield* RunsRepository

    const withRepository = <A, E>(effect: Effect.Effect<A, E, RunsRepository>) =>
      Effect.provideService(effect, RunsRepository, repository)

    return handlers.handleAll({
      create: ({ payload }) =>
        withRepository(createRun(payload)).pipe(
          Effect.catchTag("RunMockUnsupported", () =>
            reject(unprocessable("mock runs are not supported yet")),
          ),
          Effect.catchTags(sqlDefectTags),
          Effect.map(toRunDto),
        ),
      getById: ({ params }) =>
        withRepository(getRun(params.id)).pipe(
          Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
          Effect.catchTags(sqlDefectTags),
          Effect.map(toRunDto),
        ),
      list: () =>
        withRepository(listRuns).pipe(
          Effect.catchTags(sqlDefectTags),
          Effect.map((runs) => runs.map((run) => toRunDto(run))),
        ),
      cancel: ({ params }) =>
        withRepository(cancelRun(params.id)).pipe(
          Effect.catchTags({
            RunNotFound: (error) => reject(toApiError(error)),
            RunStaleWrite: (error) => reject(staleRunWrite(error.id)),
            RunTransitionError: (error) =>
              reject(
                toTransitionError({
                  id: params.id,
                  status: error.status,
                  event: error.event,
                  reason: error.reason,
                }),
              ),
          }),
          Effect.catchTags(sqlDefectTags),
          Effect.map(toRunDto),
        ),
    })
  }),
)
