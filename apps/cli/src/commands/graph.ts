import { Command } from "effect/cli"
import { Console, Effect, Option } from "effect"
import { ExitCodeError, UsageError } from "../errors.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import {
  AgentsFlag,
  AllowUnplaceableFlag,
  JsonFlag,
  ScriptsFlag,
  WorkflowFileArgument,
} from "../flags.ts"
import {
  decodeWorkflow,
  parseWorkflowJson,
  readWorkflowText,
  renderValidation,
  validateWorkflow,
} from "../graph-validate.ts"
import { printJson } from "../output.ts"

const validateHandler = (input: {
  readonly file: string
  readonly agents: Option.Option<string>
  readonly scripts: Option.Option<string>
  readonly allowUnplaceable: boolean
}) =>
  Effect.gen(function* () {
    const json = yield* JsonFlag
    const text = yield* readWorkflowText(input.file)
    const raw = yield* parseWorkflowJson(input.file, text)
    const template = yield* decodeWorkflow(input.file, raw)

    const result = yield* validateWorkflow(template, {
      agents: Option.getOrUndefined(input.agents),
      scripts: Option.getOrUndefined(input.scripts),
      allowUnplaceable: input.allowUnplaceable,
    })

    if (json) {
      yield* printJson(result)
    } else {
      yield* Console.log(renderValidation(input.file, result))
    }

    if (!result.ok) {
      return yield* new ExitCodeError({ code: EXIT_CODES.failure })
    }

    return yield* Effect.void
  })

const validateCommand = Command.make(
  "validate",
  {
    file: WorkflowFileArgument,
    agents: AgentsFlag,
    scripts: ScriptsFlag,
    allowUnplaceable: AllowUnplaceableFlag,
  },
  (config) => validateHandler(config),
)

/** `worca graph validate <file>` — the local, persistence-free validator path. */
export const graphCommand = Command.make("graph", {}, () =>
  Effect.fail(new UsageError({ message: "graph needs a subcommand: worca graph validate <file>" })),
).pipe(
  Command.withDescription("validate workflow graphs locally (V1–V31)"),
  Command.withSubcommands([validateCommand]),
  Command.withGlobalFlags([JsonFlag]),
)
