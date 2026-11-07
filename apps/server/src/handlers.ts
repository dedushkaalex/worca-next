import { RunsRepository } from "@worca-next/db"
import { newRun } from "@worca-next/domain"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "./api.ts"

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
        Effect.sync(() => newRun(payload.prompt)).pipe(
          Effect.tap((run) => repository.insert(run)),
          Effect.orDie,
        ),
      getById: ({ params }) =>
        repository.findById(params.id).pipe(
          Effect.map((found) =>
            Option.match(found, {
              onNone: () => null,
              onSome: (run) => run,
            }),
          ),
          Effect.orDie,
        ),
      list: () => repository.list.pipe(Effect.orDie),
    })
  }),
)
