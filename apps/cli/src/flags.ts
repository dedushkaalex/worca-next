import { Argument, Flag, GlobalFlag } from "effect/cli"

/** Global `--json`: structured (one JSON document) output instead of human text.
 *  Declared as a global setting so it is accepted anywhere in the command tree. */
export const JsonFlag = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDefault(false),
    Flag.withDescription("print exactly one JSON document on stdout"),
  ),
})

/** Global `--api-url`: D-CLI-2 resolution (`--api-url` > `WORCA_API_URL` >
 *  `http://127.0.0.1:4317`). Optional; the resolver owns validation. */
export const ApiUrlFlag = GlobalFlag.Setting("api-url")({
  flag: Flag.optional(Flag.String("api-url")).pipe(
    Flag.withDescription("Worca server base URL (overrides WORCA_API_URL)"),
  ),
})

/** `worca run` prompt sources: exactly one of `--prompt`/`--file`. */
export const PromptFlag = Flag.optional(Flag.String("prompt")).pipe(
  Flag.withDescription("task text (required unless --file)"),
)

export const FileFlag = Flag.optional(Flag.String("file")).pipe(
  Flag.withDescription("read the task from a file, or - for stdin"),
)

export const MockFlag = Flag.Boolean("mock").pipe(
  Flag.withDefault(false),
  Flag.withDescription("run on the deterministic mock engine (sends mock: true)"),
)

export const EngineFlag = Flag.optional(Flag.String("engine")).pipe(
  Flag.withDescription("engine id: 'mock' or 'omp' (omit to use the server default)"),
)

export const YesFlag = Flag.Boolean("yes").pipe(
  Flag.withDefault(false),
  Flag.withDescription("non-interactive; a parked run exits 3"),
)

export const NonInteractiveFlag = Flag.Boolean("non-interactive").pipe(
  Flag.withDefault(false),
  Flag.withDescription("same as --yes"),
)

export const GuardrailsFlag = Flag.optional(Flag.String("guardrails")).pipe(
  Flag.withDescription("guardrail set: permissive | normal | strict"),
)

/** `worca runs list` client-side filters (the server list is unpaginated in M1). */
export const StatusFlag = Flag.optional(Flag.String("status")).pipe(
  Flag.withDescription("exact status filter (case-insensitive)"),
)

export const LimitFlag = Flag.optional(Flag.Int("limit")).pipe(
  Flag.withDescription("maximum rows to print"),
)

/** `worca graph validate` metadata directories and the placeability relaxation. */
export const AgentsFlag = Flag.optional(Flag.String("agents")).pipe(
  Flag.withDescription("directory of agent metadata (*.meta.json) used to resolve ports"),
)

export const ScriptsFlag = Flag.optional(Flag.String("scripts")).pipe(
  Flag.withDescription("directory of script metadata (*.meta.json) used to resolve ports"),
)

export const AllowUnplaceableFlag = Flag.Boolean("allow-unplaceable").pipe(
  Flag.withDefault(false),
  Flag.withDescription("pass allowUnplaceable to the validator"),
)

/** `worca runs events` cursor + page size (the API defaults are 0/50). */
export const AfterFlag = Flag.optional(Flag.Int("after")).pipe(
  Flag.withDescription("only events with a sequence greater than this cursor"),
)

export const EventsLimitFlag = Flag.optional(Flag.Int("limit")).pipe(
  Flag.withDescription("page size (1..200; API default 50)"),
)

/** Positional arguments. */
export const IdArgument = Argument.String("id").pipe(Argument.withDescription("run id"))

export const WorkflowFileArgument = Argument.String("file").pipe(
  Argument.withDescription("workflow JSON path, or - for stdin"),
)
