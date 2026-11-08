import { RunNotFound, type RunDto } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun, transitionRun, type Run } from "@worca-next/domain"
import { DateTime, Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import {
  logApiFailure,
  statusOfErrorCode,
  toApiError,
  toTransitionError,
  unprocessable,
} from "./api/errors.ts"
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
      create: ({ payload }) => {
        // Frozen D5: `mock` is honoured by the T5.1 executor; until then the
        // request is refused with a typed 422 instead of being ignored.
        const mockRefusal =
          payload.mock === true ? unprocessable("mock runs are not supported yet") : undefined

        if (mockRefusal !== undefined) {
          return Effect.fail(mockRefusal).pipe(
            Effect.tap(() =>
              logApiFailure({
                status: statusOfErrorCode(mockRefusal.code),
                body: mockRefusal,
              }),
            ),
          )
        }

        return asDefect(
          Effect.sync(() => newRun(payload.prompt)).pipe(
            Effect.tap((run) => repository.insert(run)),
            Effect.map(toRunDto),
          ),
        )
      },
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
      list: ({ query }) =>
        asDefect(repository.list).pipe(
          Effect.map((runs) => {
            const filtered =
              query.status === undefined ? runs : runs.filter((run) => run.status === query.status)

            // No explicit limit means the full list (M1 renders it and filters
            // client-side, G9); an explicit limit is capped by the contract.
            const page = query.limit === undefined ? filtered : filtered.slice(0, query.limit)

            return page.map((run) => toRunDto(run))
          }),
        ),
      cancel: ({ params }) =>
        asDefect(repository.findById(params.id)).pipe(
          Effect.flatMap((found) =>
            Effect.fromOption(found, () => toApiError(new RunNotFound({ id: params.id }))),
          ),
          Effect.flatMap((run) =>
            Effect.mapError(transitionRun(run, "cancel", DateTime.nowUnsafe()), () =>
              toTransitionError({ id: run.id, status: run.status, event: "cancel" }),
            ),
          ),
          Effect.tap((run) => asDefect(repository.update(run))),
          Effect.tapError((body) => logApiFailure({ status: statusOfErrorCode(body.code), body })),
          Effect.map(toRunDto),
        ),
    })
  }),
)
