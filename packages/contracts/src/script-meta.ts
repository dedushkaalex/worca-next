import { Schema } from "effect"
import { MAX_PORTS_PER_SIDE, OUTPUT_WHEN, PORT_ID_RE, PORT_TYPES } from "./graph.ts"

/** Script sidecar v2 contract (`scripts/<key>.meta.json`, spec §3). Mirrors the
 *  baseline `script-meta.mjs`: the registry loader, the store's 400 path and the
 *  composer's live hints all read this vocabulary and the domain normalizer, so
 *  they can never disagree. The Schema is the WIRE contract of a sidecar file;
 *  `NormalizedScriptMeta` is what the normalizer derives from it. */

/** Keys share ONE namespace with agents (D16), so the shape is the agent key's. */
export const SCRIPT_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u
/** `#scripts/new` is the create route, and `bench` / `runtimes` are the literal
 *  segments under `/api/scripts/` — such a key saves but can never be opened.
 *  The store matches case-insensitively (express routing ignores case). */
export const RESERVED_SCRIPT_KEYS: readonly string[] = Object.freeze([
  "new",
  "bench",
  "runtimes",
] as const)

export const SCRIPT_DOMAIN_RE = /^[a-z][a-z0-9-]{0,31}$/u

/** The six agent colours, then six of the same lightness that are a SCRIPT's alone. */
const SCRIPT_COLOR_VALUES = [
  "green",
  "peach",
  "red",
  "blue",
  "violet",
  "amber",
  "teal",
  "pink",
  "indigo",
  "lime",
  "cocoa",
  "slate",
] as const
export const SCRIPT_COLORS: readonly string[] = Object.freeze(SCRIPT_COLOR_VALUES)

/** The three runtimes: an unknown runtime is a sidecar error, never a run-time surprise.
 *  `python` additionally needs an interpreter at RUN time — that is the runner's
 *  and the preflight's job, not the sidecar's. */
const SCRIPT_RUNTIME_VALUES = ["node", "shell", "python"] as const
export const SCRIPT_RUNTIMES: readonly string[] = Object.freeze(SCRIPT_RUNTIME_VALUES)
export type ScriptRuntime = (typeof SCRIPT_RUNTIME_VALUES)[number]

/** The languages a `code` param may declare: one per first-class program runtime. */
const CODE_LANGUAGE_VALUES = ["js", "python"] as const
export const CODE_LANGUAGES: readonly string[] = Object.freeze(CODE_LANGUAGE_VALUES)
export type CodeLanguage = (typeof CODE_LANGUAGE_VALUES)[number]

/** Param value types a script sidecar may declare (baseline `PARAM_TYPES`). */
const PARAM_TYPE_VALUES = ["string", "number", "boolean", "enum", "command", "code"] as const
export const PARAM_TYPES: readonly string[] = Object.freeze(PARAM_TYPE_VALUES)
export type ParamType = (typeof PARAM_TYPE_VALUES)[number]

/** The param types an import shows the user before saving (D18). */
export const CONFIRM_PARAM_TYPES: readonly string[] = Object.freeze(["command", "code"] as const)
export const MAX_PARAMS = 16

export const DEFAULT_TIMEOUT_MS = 600000
/** Baseline `MIN_TIMEOUT_MS`: a sub-second timeout is configuration noise. */
export const MIN_TIMEOUT_MS = 1000
/** Baseline `MAX_TIMEOUT_MS`: 24 h. A timer delay above 2^31-1 ms overflows and
 *  fires after ONE millisecond, so the cap stays far below that. */
export const MAX_TIMEOUT_MS = 86400000

/** Sort key a sidecar that omits `order` gets (baseline `DEFAULT_ORDER`). */
export const DEFAULT_ORDER = 999
/** Attribution stamps (`'ui' | 'cli' | 'ask:<threadId>'`) max length (workbench W19). */
export const MAX_ATTRIBUTION_BY = 80

/** Shell exit mapping (D8): 0 clean, 1 blocking, anything else an execution error. */
export const DEFAULT_EXIT_CODES = Object.freeze({
  clean: Object.freeze([0]),
  blocking: Object.freeze([1]),
})

/** A per-platform value: a string, or a `{ default, win32?, darwin?, linux? }` map. */
const PLATFORM_KEY_VALUES = ["default", "win32", "darwin", "linux"] as const
export const PLATFORM_KEYS: readonly string[] = Object.freeze(PLATFORM_KEY_VALUES)
export type PlatformKey = (typeof PLATFORM_KEY_VALUES)[number]

/** The stores a non-void output may write: the run folder or the project folder. */
const STORE_VALUES = ["run", "project"] as const
/** Filename-template tokens the engine expands: `{cycle}`, `{vsuffix}`, `{base}`. */
export const FILENAME_TOKENS: readonly string[] = Object.freeze([
  "cycle",
  "vsuffix",
  "base",
] as const)

/** Script ports may declare md/json/void; `any` stays engine-only. */
const SCRIPT_PORT_TYPE_VALUES = PORT_TYPES.filter((type) => type !== "any")
export const SCRIPT_PORT_TYPES: readonly string[] = Object.freeze(SCRIPT_PORT_TYPE_VALUES)
export type ScriptPortType = (typeof SCRIPT_PORT_TYPE_VALUES)[number]

/** Param types a WIRE may set: `command`/`code` are what the card RUNS. */
export const WIRABLE_PARAM_TYPES: readonly string[] = Object.freeze(
  PARAM_TYPES.filter((type) => !CONFIRM_PARAM_TYPES.includes(type)),
)

/** The engine-owned `params` input a placed script card opts into with
 *  `config.paramsPort`. Deliberately NOT `synthetic` — that flag means "the
 *  await gate"; `engine` only marks the port as not the script's own. */
export const PARAMS_PORT = Object.freeze({
  id: "params",
  type: "json",
  required: false,
  engine: "params",
} as const)

/** The ONE sentence every surface says when a python card cannot run on this
 *  host (workbench spec §7): the run preflight, the bench result, the V4 rule. */
export const pythonMissingSentence = (key: string): string =>
  `script "${key}" needs python 3.8 or newer — none found on this machine (set WORCA_PYTHON)`

const PlatformValueSchema = Schema.Union([
  Schema.String,
  Schema.Record(Schema.Literals(PLATFORM_KEY_VALUES), Schema.String),
])
export type ScriptPlatformValue =
  | string
  | Readonly<Partial<Record<PlatformKey, string>> & { readonly default: string }>

const ScriptPortIdSchema = Schema.String.check(Schema.isPattern(PORT_ID_RE))

const ScriptInputPortFields = {
  id: ScriptPortIdSchema,
  type: Schema.Literals(SCRIPT_PORT_TYPE_VALUES),
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  required: Schema.optional(Schema.Boolean),
  loop: Schema.optional(Schema.Boolean),
}

/** A declared script input: an agent port minus the prompt-side fields
 *  (`as`, `directive`, `expands` are refused by the normalizer). Unknown keys
 *  survive decode for forward compatibility. */
export const ScriptInputPortSchema = Schema.StructWithRest(Schema.Struct(ScriptInputPortFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptInputPort = Schema.Schema.Type<typeof ScriptInputPortSchema>

const ScriptExtraFileFields = { kind: Schema.String, glob: Schema.String }

const ScriptExtraFileSchema = Schema.StructWithRest(Schema.Struct(ScriptExtraFileFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptExtraFile = Schema.Schema.Type<typeof ScriptExtraFileSchema>

const ScriptOutputPortFields = {
  ...ScriptInputPortFields,
  when: Schema.optional(Schema.Literals(OUTPUT_WHEN)),
  filename: Schema.optional(Schema.String),
  store: Schema.optional(Schema.Literals(STORE_VALUES)),
  artifactKind: Schema.optional(Schema.String),
  extraFiles: Schema.optional(Schema.Array(ScriptExtraFileSchema)),
}

/** A declared script output: an agent output port (the script grammar allows
 *  zero outputs) plus the artifact fields a non-void port must carry. */
export const ScriptOutputPortSchema = Schema.StructWithRest(Schema.Struct(ScriptOutputPortFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptOutputPort = Schema.Schema.Type<typeof ScriptOutputPortSchema>

const ScriptVerdictSchema = Schema.Struct({ filename: Schema.String })
export type ScriptVerdict = Schema.Schema.Type<typeof ScriptVerdictSchema>

const ScriptParamFields = {
  id: ScriptPortIdSchema,
  type: Schema.Literals(PARAM_TYPE_VALUES),
  required: Schema.optional(Schema.Boolean),
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(Schema.String)),
  language: Schema.optional(Schema.Literals(CODE_LANGUAGE_VALUES)),
  default: Schema.optional(Schema.Unknown),
}

/** One param declaration. `options` is enum-only and `language` code-only; the
 *  normalizer enforces both, the Schema carries the typed form. */
export const ScriptParamSchema = Schema.StructWithRest(Schema.Struct(ScriptParamFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptParam = Schema.Schema.Type<typeof ScriptParamSchema>

const ScriptExitCodesSchema = Schema.Struct({
  clean: Schema.Array(Schema.Int),
  blocking: Schema.Array(Schema.Int),
})
export type ScriptExitCodes = Schema.Schema.Type<typeof ScriptExitCodesSchema>

const ScriptMockFields = {
  summary: Schema.optional(Schema.String),
  verdict: Schema.optional(Schema.Struct({ issues: Schema.Array(Schema.Unknown) })),
  outputs: Schema.optional(Schema.Record(Schema.String, Schema.Struct({ text: Schema.String }))),
}

const ScriptMockSchema = Schema.StructWithRest(Schema.Struct(ScriptMockFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])

const ScriptPortsConfigSchema = Schema.Struct({
  inputs: Schema.Array(ScriptInputPortSchema),
  outputs: Schema.Array(ScriptOutputPortSchema),
})
export type ScriptPortsConfig = Schema.Schema.Type<typeof ScriptPortsConfigSchema>

const ScriptMetaFields = {
  metaVersion: Schema.Literal(2),
  key: Schema.String.check(Schema.isPattern(SCRIPT_KEY_RE)),
  displayName: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  color: Schema.optional(Schema.Literals(SCRIPT_COLOR_VALUES)),
  icon: Schema.optional(Schema.String),
  domain: Schema.optional(Schema.String),
  order: Schema.optional(Schema.Finite),
  runtime: Schema.Literals(SCRIPT_RUNTIME_VALUES),
  file: Schema.optional(PlatformValueSchema),
  command: Schema.optional(PlatformValueSchema),
  params: Schema.optional(Schema.Array(ScriptParamSchema)),
  timeoutMs: Schema.optional(Schema.Int),
  exitCodes: Schema.optional(ScriptExitCodesSchema),
  verdict: Schema.optional(ScriptVerdictSchema),
  ports: Schema.optional(Schema.Literal("config")),
  defaultPorts: Schema.optional(ScriptPortsConfigSchema),
  inputs: Schema.optional(Schema.Array(ScriptInputPortSchema)),
  outputs: Schema.optional(Schema.Array(ScriptOutputPortSchema)),
  mock: Schema.optional(ScriptMockSchema),
  placeable: Schema.optional(Schema.Boolean),
  createdBy: Schema.optional(Schema.String),
  updatedBy: Schema.optional(Schema.String),
}

/** A script sidecar file on the wire. Unknown keys survive decode via the
 *  record rest (forward-compatible sidecars); every semantic rule (defaults,
 *  reserved ids, limits, mutual exclusions) belongs to the normalizer. */
export const ScriptMetaSchema = Schema.StructWithRest(Schema.Struct(ScriptMetaFields), [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptMeta = Schema.Schema.Type<typeof ScriptMetaSchema>

/** One param a sidecar declares — the loose shape V22 reads `config.params`
 *  against (the typed wire form is `ScriptParam`). */
export interface ScriptParamDecl {
  readonly id: string
  readonly type: string
  readonly required?: boolean
  readonly options?: readonly string[]
  readonly default?: unknown
}

/** What the domain `normalizeScriptMeta` derives from a sidecar: every default
 *  materialized, both the fixed-ports and the `ports: "config"` variants, and
 *  the `portSummary` sentence the palette shows. Meaningful only when the
 *  normalizer reports no errors. */
export interface NormalizedScriptMeta {
  readonly metaVersion: 2
  readonly key: string
  readonly displayName: string
  readonly description: string
  readonly color: string
  readonly icon: string
  readonly domain: string
  readonly order: number
  readonly runtime: ScriptRuntime
  readonly file: ScriptPlatformValue | null
  readonly command: ScriptPlatformValue | null
  readonly timeoutMs: number
  readonly params: readonly ScriptParam[]
  readonly portSummary: string
  readonly exitCodes?: ScriptExitCodes
  readonly verdict?: ScriptVerdict
  readonly ports?: "config"
  readonly defaultPorts?: {
    readonly inputs: readonly ScriptInputPort[]
    readonly outputs: readonly ScriptOutputPort[]
  }
  readonly inputs?: readonly ScriptInputPort[]
  readonly outputs?: readonly ScriptOutputPort[]
  readonly mock?: unknown
  readonly placeable?: false
  readonly createdBy?: string
  readonly updatedBy?: string
}

/** Re-exported so the normalizer's port-limit sentence and the Schema agree. */
export const SCRIPT_MAX_PORTS_PER_SIDE = MAX_PORTS_PER_SIDE
