import { RUN_STATUSES, type RunDto, type RunStatus } from "@worca-next/contracts"
import { Command } from "effect/cli"
import type { HttpClient } from "effect/http"
import { Console, DateTime, Effect, Option } from "effect"
import { ExitCodeError, ServerResponseError, UsageError, type CliApiError } from "../errors.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import {
  AfterFlag,
  ApiUrlFlag,
  EventsLimitFlag,
  IdArgument,
  JsonFlag,
  LimitFlag,
  StatusFlag,
} from "../flags.ts"
import {
  cancelRunApi,
  fetchRun,
  fetchRunEvents,
  fetchRunsList,
  pauseRunApi,
  resumeRunApi,
} from "../http.ts"
import { printJson } from "../output.ts"
import { renderRunDetail, renderRunsTable } from "../render.ts"
import { requestOptions } from "./options.ts"

const statusOf = (value: string): RunStatus | undefined => {
  const normalized = value.toLowerCase()

  return RUN_STATUSES.find((status) => status === normalized)
}

const wantedStatus = (
  status: Option.Option<string>,
): Effect.Effect<RunStatus | undefined, UsageError> => {
  if (Option.isNone(status) || status.value === "") {
    return Effect.undefined
  }

  const wanted = statusOf(status.value)

  return wanted === undefined
    ? Effect.fail(
        new UsageError({
          message: `invalid --status ${JSON.stringify(status.value)}; expected one of: ${RUN_STATUSES.join(", ")}`,
        }),
      )
    : Effect.succeed(wanted)
}

const limitOf = (limit: Option.Option<number>): Effect.Effect<number | undefined, UsageError> =>
  Option.isSome(limit) && limit.value < 1
    ? Effect.fail(new UsageError({ message: "--limit must be a positive integer" }))
    : Effect.succeed(Option.getOrUndefined(limit))

const selectRuns = (input: {
  readonly runs: ReadonlyArray<RunDto>
  readonly status: RunStatus | undefined
  readonly limit: number | undefined
}): ReadonlyArray<RunDto> => {
  const filtered =
    input.status === undefined
      ? input.runs
      : input.runs.filter((run) => run.status === input.status)

  return input.limit === undefined ? filtered : filtered.slice(0, input.limit)
}

/** The frozen empty-list lines (`docs/product/cli-journey.md` §4.2): an empty
 *  read is success, and a filter says which filter matched nothing. */
const emptyListLine = (status: RunStatus | undefined): string =>
  status === undefined
    ? 'No runs yet. Start one with: worca run --prompt "<task>"'
    : `No runs match --status ${status}.`

const noRun = (id: string): Effect.Effect<never, ExitCodeError> =>
  Effect.andThen(
    Console.error(`worca: no run with id ${JSON.stringify(id)}`),
    new ExitCodeError({ code: EXIT_CODES.failure }),
  )

const listHandler = (input: {
  readonly status: Option.Option<string>
  readonly limit: Option.Option<number>
}) =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const options = yield* requestOptions
    const wanted = yield* wantedStatus(input.status)
    const limit = yield* limitOf(input.limit)
    const runs = yield* fetchRunsList(options.apiUrl, options.timeoutMillis)
    const bounded = selectRuns({ runs, status: wanted, limit })

    if (json) {
      return yield* printJson(bounded)
    }

    if (bounded.length === 0) {
      return yield* Console.log(emptyListLine(wanted))
    }

    const now = yield* DateTime.now

    return yield* Console.log(renderRunsTable(bounded, now))
  })

const showHandler = (id: string) =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const options = yield* requestOptions
    const found = yield* fetchRun(options.apiUrl, options.timeoutMillis, id).pipe(Effect.result)

    if (found["_tag"] === "Failure") {
      if (found.failure instanceof ServerResponseError && found.failure.status === 404) {
        return yield* noRun(id)
      }

      return yield* found.failure
    }

    if (!json) {
      const now = yield* DateTime.now

      return yield* Console.log(renderRunDetail(found.success, now))
    }

    return yield* printJson(found.success)
  })

const eventsHandler = (input: {
  readonly id: string
  readonly after: Option.Option<number>
  readonly limit: Option.Option<number>
}) =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const options = yield* requestOptions

    const events = yield* fetchRunEvents(options.apiUrl, options.timeoutMillis, {
      id: input.id,
      after: Option.getOrUndefined(input.after),
      limit: Option.getOrUndefined(input.limit),
    }).pipe(Effect.result)

    if (events["_tag"] === "Failure") {
      if (events.failure instanceof ServerResponseError && events.failure.status === 404) {
        return yield* noRun(input.id)
      }

      return yield* events.failure
    }

    if (json) {
      return yield* printJson(events.success)
    }

    for (const event of events.success) {
      yield* Console.log(`#${event.sequence} ${event.type} ${event.eventId}`)
    }

    return yield* Effect.void
  })

/** One run-control command shape (`cancel`/`pause`/`resume`): the API call, the
 *  404 data-miss line and the human past-tense confirmation. */
const controlHandler =
  (input: {
    readonly action: (
      apiUrl: string,
      timeoutMillis: number,
      id: string,
    ) => Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient>
    readonly past: string
  }) =>
  (id: string) =>
    Effect.gen(function* () {
      const json = yield* JsonFlag
      const options = yield* requestOptions

      const outcome = yield* input
        .action(options.apiUrl, options.timeoutMillis, id)
        .pipe(Effect.result)

      if (outcome["_tag"] === "Failure") {
        if (outcome.failure instanceof ServerResponseError && outcome.failure.status === 404) {
          return yield* noRun(id)
        }

        return yield* outcome.failure
      }

      if (json) {
        return yield* printJson(outcome.success)
      }

      return yield* Console.log(`Run ${outcome.success.id} ${input.past}`)
    })

const controlCommand = (
  name: "cancel" | "pause" | "resume",
  action: (
    apiUrl: string,
    timeoutMillis: number,
    id: string,
  ) => Effect.Effect<RunDto, CliApiError, HttpClient.HttpClient>,
  past: string,
) => Command.make(name, { id: IdArgument }, (config) => controlHandler({ action, past })(config.id))

const eventsCommand = Command.make(
  "events",
  { id: IdArgument, after: AfterFlag, limit: EventsLimitFlag },
  (config) => eventsHandler({ id: config.id, after: config.after, limit: config.limit }),
)

const cancelCommand = controlCommand("cancel", cancelRunApi, "cancelled")
const pauseCommand = controlCommand("pause", pauseRunApi, "paused")
const resumeCommand = controlCommand("resume", resumeRunApi, "resumed")

const listCommand = Command.make("list", { status: StatusFlag, limit: LimitFlag }, (config) =>
  listHandler(config),
)

const showCommand = Command.make("show", { id: IdArgument }, (config) => showHandler(config.id))

/** `worca runs` = `worca runs list` (legacy parity); `show`/`cancel` plus the
 *  T3.10a control commands (`pause`/`resume`) complete the CLI surface. */
export const runsCommand = Command.make("runs", {}, () =>
  listHandler({ status: Option.none(), limit: Option.none() }),
).pipe(
  Command.withDescription("see and control runs through the HTTP API"),
  Command.withSubcommands([
    listCommand,
    showCommand,
    eventsCommand,
    cancelCommand,
    pauseCommand,
    resumeCommand,
  ]),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
