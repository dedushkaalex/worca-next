import { RunNotFound } from "@worca-next/contracts"
import { RunsRepository } from "@worca-next/db"
import { newRun } from "@worca-next/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { toApiError } from "./api/errors.ts"
import { Api } from "./api/index.ts"

const asDefect = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A> =>
  effect.pipe(
    Effect.tapCause((cause) => Effect.logError(cause)),
    Effect.orDie,
  )

export const SystemHandlers = HttpApiBuilder.group(Api, "system", (handlers) =>
  Effect.succeed(
    handlers.handle("health", () => Effect.succeed({ ok: true as const, service: "worca-next" })),
  ),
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
          ),
        ),
      getById: ({ params }) =>
        asDefect(repository.findById(params.id)).pipe(
          Effect.flatMap((found) =>
            Effect.fromOption(found, () => toApiError(new RunNotFound({ id: params.id }))),
          ),
        ),
      list: () => asDefect(repository.list),
    })
  }),
)
