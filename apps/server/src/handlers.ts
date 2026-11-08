import type { ApiErrorBodyWithCode, RunDto } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { ExecutionBackend, RunStatusWriter } from "@worca-next/execution"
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
    const writer = yield* RunStatusWriter
    const backend = yield* ExecutionBackend

    const withServices = <A, E>(
      effect: Effect.Effect<A, E, RunsRepository | RunStatusWriter | ExecutionBackend>,
    ) =>
      effect.pipe(
        Effect.provideService(RunsRepository, repository),
        Effect.provideService(RunStatusWriter, writer),
        Effect.provideService(ExecutionBackend, backend),
      )

    return handlers.handleAll({
      create: ({ payload }) =>
        withServices(createRun(payload)).pipe(
          Effect.catchTag("RunEngineUnsupported", () =>
            reject(unprocessable("real engines are not available until T5.2")),
          ),
          Effect.map(toRunDto),
        ),
      getById: ({ params }) =>
        withServices(getRun(params.id)).pipe(
          Effect.catchTag("RunNotFound", (error) => reject(toApiError(error))),
          Effect.map(toRunDto),
        ),
      list: () =>
        withServices(listRuns).pipe(Effect.map((runs) => runs.map((run) => toRunDto(run)))),
      cancel: ({ params }) =>
        withServices(cancelRun(params.id)).pipe(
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
          Effect.map(toRunDto),
        ),
    })
  }),
)
