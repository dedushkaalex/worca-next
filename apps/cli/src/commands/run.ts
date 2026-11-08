import type { CreateRunInput, RunDto, RunStatus } from "@worca-next/contracts"
import { Command } from "effect/cli"
import { Console, Effect, Option, Ref, Stdio } from "effect"
import type { FileSystem } from "effect"
import type { HttpClient } from "effect/http"
import { ExitCodeError, ServerUnreachableError, UsageError } from "../errors.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import {
  ApiUrlFlag,
  EngineFlag,
  FileFlag,
  JsonFlag,
  MockFlag,
  NonInteractiveFlag,
  PromptFlag,
  YesFlag,
} from "../flags.ts"
import { readWorkflowText } from "../graph-validate.ts"
import { cancelRunApi, createRunApi, fetchRun } from "../http.ts"
import { humanDuration, isParkedStatus, runDurationMillis, statusWord } from "../render.ts"
import {
  cancelAndSettle,
  exitCodeForRun,
  watchUntilTerminal,
  type CancelOutcome,
  type RunPolling,
  type RunWatchDeps,
} from "../run-watch.ts"
import { setInterruptExitCode } from "../signals.ts"
import { pollingOptions, requestOptions } from "./options.ts"

interface RunInput {
  readonly prompt: Option.Option<string>
  readonly file: Option.Option<string>
  readonly mock: boolean
  readonly engine: Option.Option<string>
  readonly yes: boolean
  readonly nonInteractive: boolean
}

const printJson = (value: unknown): Effect.Effect<void> => Console.log(JSON.stringify(value))

const taskText = (input: {
  readonly prompt: Option.Option<string>
  readonly file: Option.Option<string>
}): Effect.Effect<string, UsageError, FileSystem.FileSystem | Stdio.Stdio> =>
  Effect.gen(function* () {
    if (Option.isSome(input.prompt) && Option.isSome(input.file)) {
      return yield* new UsageError({ message: "pass exactly one of --prompt or --file" })
    }

    if (Option.isSome(input.prompt)) {
      if (input.prompt.value.trim() === "") {
        return yield* new UsageError({ message: "--prompt must be non-empty" })
      }

      return input.prompt.value
    }

    if (Option.isNone(input.file)) {
      return yield* new UsageError({ message: "pass --prompt or --file" })
    }

    const text = yield* readWorkflowText(input.file.value)

    if (text.trim() === "") {
      return yield* new UsageError({ message: `${input.file.value} is empty` })
    }

    return text
  })

const mockFlag = (
  mock: boolean,
  engine: Option.Option<string>,
): Effect.Effect<boolean, UsageError> => {
  if (Option.isNone(engine)) {
    return Effect.succeed(mock)
  }

  return engine.value === "mock"
    ? Effect.succeed(true)
    : Effect.fail(
        new UsageError({
          message: `engine ${JSON.stringify(engine.value)} is not available in this milestone (only 'mock')`,
        }),
      )
}

const createInput = (prompt: string, mock: boolean): CreateRunInput => ({
  prompt,
  ...(mock ? { mock: true } : {}),
})

const createError = <E>(error: E): Effect.Effect<never, E> =>
  error instanceof ServerUnreachableError
    ? Effect.andThen(
        Console.error("worca: request outcome unknown for run creation; check: worca runs list"),
        Effect.fail(error),
      )
    : Effect.fail(error)

const transitionLine = (statuses: ReadonlyArray<RunStatus>): string =>
  statuses.map((status) => statusWord(status)).join(" → ")

const summary = (run: RunDto, statuses: ReadonlyArray<RunStatus>): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Console.log(`  ${transitionLine([...statuses, run.status])}`)

    if (run.status === "done") {
      yield* Console.log(`  done in ${humanDuration(runDurationMillis(run))}`)
      yield* Console.log(`  next: worca runs show ${run.id}`)
    } else if (isParkedStatus(run.status)) {
      yield* Console.log(`  parked (${run.status}) — resume later`)
    } else {
      yield* Console.error(`worca: run ${run.id} ${run.status}`)
    }
  })

const reportCancel = (
  input: { readonly id: RunDto["id"] },
  outcome: CancelOutcome,
): Effect.Effect<void> => {
  if (outcome["_tag"] === "failed") {
    setInterruptExitCode(EXIT_CODES.sigint)

    return Console.error(
      `worca: interrupted and the cancel could not be delivered; the outcome is unknown — check: worca runs show ${input.id}`,
    )
  }

  if (outcome["_tag"] === "cancel-stuck") {
    setInterruptExitCode(EXIT_CODES.failure)

    return Console.error(
      `worca: cancel delivered, but the run is still ${outcome.run.status} — check: worca runs show ${input.id}`,
    )
  }

  setInterruptExitCode(exitCodeForRun(outcome.run, false))

  return Console.error(`worca: run ${outcome.run.id} ${outcome.run.status}`)
}

const interrupted = (input: {
  readonly id: RunDto["id"]
  readonly deps: RunWatchDeps<HttpClient.HttpClient>
  readonly polling: RunPolling
  readonly interactive: boolean
}): Effect.Effect<void, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    yield* Console.error(`worca: cancelling run ${input.id}`)

    const outcome = yield* cancelAndSettle({
      id: input.id,
      deps: input.deps,
      polling: input.polling,
      onCancelling: Effect.void,
      onStatus: () => Effect.void,
    })

    yield* reportCancel(input, outcome)
  }).pipe(Effect.uninterruptible)

const runSetup = (input: RunInput) =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const options = yield* requestOptions
    const polling = yield* pollingOptions
    const stdio = yield* Stdio.Stdio
    const tty = yield* stdio.stdoutIsTerminal

    return {
      json,
      options,
      polling,
      interactive: tty && !input.yes && !input.nonInteractive,
      mock: yield* mockFlag(input.mock, input.engine),
      prompt: yield* taskText({ prompt: input.prompt, file: input.file }),
    }
  })

const depsOf = (options: {
  readonly apiUrl: string
  readonly timeoutMillis: number
}): RunWatchDeps<HttpClient.HttpClient> => ({
  getRun: (id) => fetchRun(options.apiUrl, options.timeoutMillis, id),
  cancel: (id) => cancelRunApi(options.apiUrl, options.timeoutMillis, id),
})

const timeoutError = (input: {
  readonly id: RunDto["id"]
  readonly timeoutMillis: number
}): Effect.Effect<never, ExitCodeError> =>
  Effect.gen(function* () {
    yield* Console.error(
      `worca: run ${input.id} did not settle within ${input.timeoutMillis} ms; check: worca runs show ${input.id}`,
    )

    return yield* new ExitCodeError({ code: EXIT_CODES.failure })
  })

const settleCode = (input: {
  readonly outcome: { readonly ["_tag"]: string; readonly run?: RunDto }
  readonly json: boolean
  readonly statuses: ReadonlyArray<RunStatus>
  readonly interactive: boolean
}): Effect.Effect<void, ExitCodeError> =>
  Effect.gen(function* () {
    if (input.outcome.run === undefined) {
      return yield* new ExitCodeError({ code: EXIT_CODES.failure })
    }

    if (input.json) {
      yield* printJson(input.outcome.run)
    } else {
      yield* summary(input.outcome.run, input.statuses)
    }

    const code = exitCodeForRun(input.outcome.run, input.interactive)

    if (code !== EXIT_CODES.success) {
      return yield* new ExitCodeError({ code })
    }

    return yield* Effect.void
  })

const runHandler = (input: RunInput) =>
  Effect.gen(function* () {
    const setup = yield* runSetup(input)

    const created = yield* createRunApi(
      setup.options.apiUrl,
      setup.options.timeoutMillis,
      createInput(setup.prompt, setup.mock),
    ).pipe(Effect.result)

    if (created["_tag"] === "Failure") {
      return yield* createError(created.failure)
    }

    const run = created.success

    if (!setup.json) {
      yield* Console.log(`Run ${run.id} created`)
    }

    const statuses = yield* Ref.make<ReadonlyArray<RunStatus>>([run.status])
    const deps = depsOf(setup.options)

    const onStatus = (next: RunDto) =>
      Ref.update(statuses, (current) => [...current, next.status]).pipe(Effect.asVoid)

    const watched = watchUntilTerminal({ first: run, deps, polling: setup.polling, onStatus }).pipe(
      Effect.onInterrupt(() =>
        interrupted({ id: run.id, deps, polling: setup.polling, interactive: setup.interactive }),
      ),
    )

    const outcome = yield* watched

    if (outcome["_tag"] === "timed-out") {
      return yield* timeoutError({ id: run.id, timeoutMillis: setup.polling.timeoutMillis })
    }

    return yield* settleCode({
      outcome,
      json: setup.json,
      statuses: yield* Ref.get(statuses),
      interactive: setup.interactive,
    })
  })

/** `worca run (--prompt | --file) [--mock] [--engine mock] ...` — create, print the
 *  id, poll to terminal, settle per the frozen exit table; Ctrl-C performs the
 *  cancel handshake through `run-watch.ts`. */
export const runCommand = Command.make(
  "run",
  {
    prompt: PromptFlag,
    file: FileFlag,
    mock: MockFlag,
    engine: EngineFlag,
    yes: YesFlag,
    nonInteractive: NonInteractiveFlag,
  },
  (config) => runHandler(config),
).pipe(
  Command.withDescription("start a run and watch it until it settles"),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
