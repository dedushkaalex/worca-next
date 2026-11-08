import { RunNotFound, type RunDto } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun, type Run } from "@worca-next/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { logApiFailure, statusOfErrorCode, toApiError } from "./api/errors.ts"
import { Api } from "./api/index.ts"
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

const asDefect = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A> =>
  effect.pipe(
    Effect.tapCause((cause) => Effect.logError(cause)),
    Effect.orDie,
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

    return handlers.handleAll({
      create: ({ payload }) =>
        asDefect(
          Effect.sync(() => newRun(payload.prompt)).pipe(
            Effect.tap((run) => repository.insert(run)),
            Effect.map(toRunDto),
          ),
        ),
      getById: ({ params }) =>
        asDefect(repository.findById(params.id)).pipe(
          Effect.flatMap((found) =>
            Effect.fromOption(found, () => toApiError(new RunNotFound({ id: params.id }))),
          ),
          // The 404 envelope is produced by HttpApi from the typed endpoint
          // error, so the producer logs it here (the middleware sees only the
          // failures it classifies itself).
          Effect.tapError((body) => logApiFailure({ status: statusOfErrorCode(body.code), body })),
          Effect.map(toRunDto),
        ),
      list: () =>
        asDefect(repository.list).pipe(Effect.map((runs) => runs.map((run) => toRunDto(run)))),
    })
  }),
)
