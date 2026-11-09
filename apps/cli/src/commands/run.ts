import {
  GUARDRAIL_MODES,
  isGuardrailsMode,
  type CreateRunInput,
  type GuardrailsMode,
  type RunDto,
  type RunStatus,
} from "@worca-next/contracts"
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
  GuardrailsFlag,
  JsonFlag,
  MockFlag,
  NonInteractiveFlag,
  PromptFlag,
  YesFlag,
} from "../flags.ts"
import { readWorkflowText } from "../graph-validate.ts"
import { cancelRunApi, createRunApi, fetchRun } from "../http.ts"
import { printJson } from "../output.ts"
import { humanDuration, isParkedStatus, runDurationMillis, statusWord } from "../render.ts"
import {
  CANCELLING_RUN,
  INTERRUPTED_BEFORE_CREATE,
  cancelAndSettle,
  cancelReport,
  exitCodeForRun,
  runFailureLine,
  watchUntilTerminal,
  type CancelOutcome,
  type RunPolling,
  type RunWatchDeps,
  type SettledOutcome,
} from "../run-watch.ts"
import { setInterruptExitCode } from "../signals.ts"
import { pollingOptions, requestOptions } from "./options.ts"

interface RunInput {
  readonly prompt: Option.Option<string>
  readonly file: Option.Option<string>
  readonly mock: boolean
  readonly engine: Option.Option<string>
  readonly guardrails: Option.Option<string>
  readonly yes: boolean
  readonly nonInteractive: boolean
}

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

  if (mock) {
    return Effect.fail(new UsageError({ message: "use either --mock or --engine, not both" }))
  }

  if (engine.value === "mock") {
    return Effect.succeed(true)
  }

  return engine.value === "omp"
    ? Effect.succeed(false)
    : Effect.fail(
        new UsageError({
          message: `engine ${JSON.stringify(engine.value)} is not recognised (use 'mock' or 'omp')`,
        }),
      )
}

/** The per-run guardrail override: `undefined` lets the server env default
 *  apply; an unrecognized value is a usage error (exit 2, no request). */
const guardrailsMode = (
  flag: Option.Option<string>,
): Effect.Effect<GuardrailsMode | undefined, UsageError> => {
  if (Option.isNone(flag)) {
    return Effect.undefined
  }

  return isGuardrailsMode(flag.value)
    ? Effect.succeed(flag.value)
    : Effect.fail(
        new UsageError({
          message: `invalid --guardrails ${JSON.stringify(flag.value)}; expected one of: ${GUARDRAIL_MODES.join(", ")}`,
        }),
      )
}

export const createInput = (
  prompt: string,
  mock: boolean,
  guardrails: GuardrailsMode | undefined,
): CreateRunInput => ({
  prompt,
  ...(mock ? { mock: true } : {}),
  ...(guardrails === undefined ? {} : { guardrails }),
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
      yield* Console.error(runFailureLine(run))
    }
  })

const reportCancel = (outcome: CancelOutcome): Effect.Effect<void> => {
  const report = cancelReport(outcome)

  setInterruptExitCode(report.interruptCode)

  return Console.error(report.message)
}

const interrupted = (input: {
  readonly id: RunDto["id"]
  readonly deps: RunWatchDeps<HttpClient.HttpClient>
  readonly polling: RunPolling
}): Effect.Effect<void, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    yield* Console.error(CANCELLING_RUN)

    const outcome = yield* cancelAndSettle({
      id: input.id,
      deps: input.deps,
      polling: input.polling,
      onCancelling: Effect.void,
      onStatus: () => Effect.void,
    })

    yield* reportCancel(outcome)
  }).pipe(Effect.uninterruptible)

/** Before the id line exists there is nothing to cancel: report the ambiguous
 *  creation and let the runtime's interrupt mapping exit 130 (§3.4). */
const interruptedBeforeCreate: Effect.Effect<void> = Effect.gen(function* () {
  setInterruptExitCode(EXIT_CODES.sigint)

  yield* Console.error(INTERRUPTED_BEFORE_CREATE)
})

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
      guardrails: yield* guardrailsMode(input.guardrails),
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
  readonly outcome: SettledOutcome
  readonly json: boolean
  readonly statuses: ReadonlyArray<RunStatus>
  readonly interactive: boolean
}): Effect.Effect<void, ExitCodeError> =>
  Effect.gen(function* () {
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
      createInput(setup.prompt, setup.mock, setup.guardrails),
    ).pipe(
      Effect.onInterrupt(() => interruptedBeforeCreate),
      Effect.result,
    )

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
      Effect.onInterrupt(() => interrupted({ id: run.id, deps, polling: setup.polling })),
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

/** `worca run (--prompt | --file) [--mock | --engine mock|omp] ...` — create, print the
 *  id, poll to terminal, settle per the frozen exit table; Ctrl-C performs the
 *  cancel handshake through `run-watch.ts`. */
export const runCommand = Command.make(
  "run",
  {
    prompt: PromptFlag,
    file: FileFlag,
    mock: MockFlag,
    engine: EngineFlag,
    guardrails: GuardrailsFlag,
    yes: YesFlag,
    nonInteractive: NonInteractiveFlag,
  },
  (config) => runHandler(config),
).pipe(
  Command.withDescription("start a run and watch it until it settles"),
  Command.withGlobalFlags([JsonFlag, ApiUrlFlag]),
)
