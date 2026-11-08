import { EngineError, type RunId } from "@worca-next/contracts"
import { Effect, Schema } from "effect"

/** The OMP flags this adapter owns. Provider credentials are never part of the
 *  config: OMP reads them from its own profiles/plan (auth stays OMP-native). */
export const OMP_THINKING_LEVELS = Object.freeze([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "auto",
] as const)
export const OMP_APPROVAL_MODES = Object.freeze([
  "always-ask",
  "always-ask-cached",
  "write",
  "yolo",
] as const)

const NonEmpty = Schema.NonEmptyString

/** Per-run adapter config (validated at the adapter boundary, never in the
 *  shared kernel). All fields are optional with OMP-native defaults. */
export const OmpConfigSchema = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  sessionDir: Schema.optional(Schema.String),
  /** Resume an existing OMP session by id/prefix/path (`--resume`). */
  resume: Schema.optional(Schema.String),
  /** Resume *and* continue unfinished work (`--restore <session-file>`). */
  restore: Schema.optional(Schema.String),
  model: Schema.optional(NonEmpty),
  smol: Schema.optional(NonEmpty),
  slow: Schema.optional(NonEmpty),
  plan: Schema.optional(NonEmpty),
  thinking: Schema.optional(Schema.Literals(OMP_THINKING_LEVELS)),
  /** e.g. "10m", "1h" or a number of seconds. */
  maxTime: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  maxCost: Schema.optional(Schema.Finite),
  tools: Schema.optional(Schema.Array(NonEmpty)),
  noTools: Schema.optional(Schema.Boolean),
  approvalMode: Schema.optional(Schema.Literals(OMP_APPROVAL_MODES)),
  profile: Schema.optional(Schema.String),
  /** Extra argv appended verbatim (T5.3 config overlays/hooks use this seam). */
  extraArgs: Schema.optional(Schema.Array(Schema.String)),
})
export type OmpConfig = typeof OmpConfigSchema.Type

/** Parse the opaque `EngineRequest.config`; a bad shape is a typed protocol
 *  error at the adapter boundary, not a crash inside the process spawn. */
export const parseOmpConfig = (
  runId: RunId,
  config: unknown,
): Effect.Effect<OmpConfig, EngineError> =>
  config === undefined
    ? Effect.succeed({})
    : Schema.decodeUnknownEffect(OmpConfigSchema)(config).pipe(
        Effect.mapError(
          (error) =>
            new EngineError({
              runId,
              reason: "protocol",
              message: `invalid OMP adapter config: ${error.message}`,
            }),
        ),
      )

const flag = (name: string, value: string | number | undefined): readonly string[] =>
  value === undefined ? [] : [`--${name}`, String(value)]

const listArg = (name: string, values: readonly string[] | undefined): readonly string[] =>
  values === undefined || values.length === 0 ? [] : [`--${name}`, values.join(",")]

/** Build the argv array (never a shell string). Deterministic order so tests
 *  can assert the exact command. */
export const ompArgs = (config: OmpConfig): readonly string[] => [
  "--mode",
  "rpc",
  "--no-title",
  ...flag("cwd", config.cwd),
  ...flag("session-dir", config.sessionDir),
  ...flag("resume", config.resume),
  ...flag("restore", config.restore),
  ...flag("model", config.model),
  ...flag("smol", config.smol),
  ...flag("slow", config.slow),
  ...flag("plan", config.plan),
  ...flag("thinking", config.thinking),
  ...flag("max-time", config.maxTime),
  ...flag("max-cost", config.maxCost),
  ...listArg("tools", config.tools),
  ...(config.noTools === true ? ["--no-tools"] : []),
  ...flag("approval-mode", config.approvalMode),
  ...flag("profile", config.profile),
  ...(config.extraArgs ?? []),
]

/** The env OMP receives: inherited plus the non-secret profile knob. Provider
 *  auth always comes from OMP's own profile store — never from our process. */
export const ompEnv = (base: NodeJS.ProcessEnv, config: OmpConfig): NodeJS.ProcessEnv => ({
  ...base,
  ...(config.profile === undefined ? {} : { OMP_PROFILE: config.profile }),
})
