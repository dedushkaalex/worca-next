import { Schema } from "effect"
import {
  AGENT_COLORS,
  AGENT_DEFAULT_ORDER,
  AGENT_DOMAIN_RE,
  AGENT_KEY_RE,
  AGENT_OUTPUT_STORES,
  AGENT_OUTPUT_WHEN,
  AGENT_PORT_TYPES,
  AGENT_RESERVED_PORT_ID,
} from "./agent-meta.ts"
import { MAX_PORTS_PER_SIDE, PORT_ID_RE, type PortType } from "./graph.ts"

/** Script sidecar v2 contract (`scripts/<key>.meta.json`, spec §3). Mirrors the
 *  baseline `script-meta.mjs`: the registry loader, the store's 400 path and the
 *  composer's live hints all read this vocabulary and the domain normalizer.
 *
 *  `ScriptMetaSchema` is the NORMALIZED sidecar contract — the shape
 *  `normalizeScriptMeta` derives (defaults materialized) — following the
 *  `AgentMetaSchema` precedent. Raw sidecars are decoded by the normalizer
 *  (baseline semantics: trim, Number() coercion, per-value fallbacks); the
 *  Schema is the canonical store shape. Ports share ONE grammar with agents:
 *  the agent port minus the prompt-side fields (`as`, `directive`, `expands`). */

/** Keys share ONE namespace with agents (D16), so the shape is the agent key's. */
export const SCRIPT_KEY_RE = AGENT_KEY_RE
/** A domain is kebab-case; the same grammar the Agents page groups by. */
export const SCRIPT_DOMAIN_RE = AGENT_DOMAIN_RE
/** `#scripts/new` is the create route, and `bench` / `runtimes` are the literal
 *  segments under `/api/scripts/` — such a key saves but can never be opened.
 *  The store matches case-insensitively (express routing ignores case). */
export const RESERVED_SCRIPT_KEYS: readonly string[] = Object.freeze([
  "new",
  "bench",
  "runtimes",
] as const)

/** The six agent colours plus six of the same lightness that are a SCRIPT's alone. */
export const SCRIPT_COLORS = Object.freeze([
  ...AGENT_COLORS,
  "teal",
  "pink",
  "indigo",
  "lime",
  "cocoa",
  "slate",
] as const)
export type ScriptColor = (typeof SCRIPT_COLORS)[number]

/** The three runtimes: an unknown runtime is a sidecar error, never a run-time
 *  surprise. `python` additionally needs an interpreter at RUN time. */
export const SCRIPT_RUNTIMES = Object.freeze(["node", "shell", "python"] as const)
export type ScriptRuntime = (typeof SCRIPT_RUNTIMES)[number]

/** The languages a `code` param may declare: one per first-class program runtime. */
export const CODE_LANGUAGES = Object.freeze(["js", "python"] as const)
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]

/** Param value types a script sidecar may declare (baseline `PARAM_TYPES`). */
export const PARAM_TYPES = Object.freeze([
  "string",
  "number",
  "boolean",
  "enum",
  "command",
  "code",
] as const)
export type ParamType = (typeof PARAM_TYPES)[number]

/** The param types an import shows the user before saving (D18). */
export const CONFIRM_PARAM_TYPES = Object.freeze(["command", "code"] as const)
/** Baseline `MAX_PARAMS`: a card with more params cannot be authored sanely. */
export const MAX_PARAMS = 16

/** Baseline `DEFAULT_TIMEOUT_MS`: 10 minutes when the sidecar omits one. */
export const DEFAULT_TIMEOUT_MS = 600000
/** Baseline `MIN_TIMEOUT_MS`: a sub-second timeout is configuration noise. */
export const MIN_TIMEOUT_MS = 1000
/** Baseline `MAX_TIMEOUT_MS`: 24 h. A timer delay above 2^31-1 ms overflows and
 *  fires after ONE millisecond, so the cap stays far below that. */
export const MAX_TIMEOUT_MS = 86400000

/** The stores a script output may write (same vocabulary as agent outputs). */
export const SCRIPT_OUTPUT_STORES = AGENT_OUTPUT_STORES
export type ScriptOutputStore = (typeof SCRIPT_OUTPUT_STORES)[number]

/** Sort key a sidecar that omits `order` gets (shared agent default). */
export const DEFAULT_ORDER = AGENT_DEFAULT_ORDER
/** Attribution stamps (`'ui' | 'cli' | 'ask:<threadId>'`) max length (W19). */
export const MAX_ATTRIBUTION_BY = 80

/** Shell exit mapping (D8): 0 clean, 1 blocking, anything else an execution error. */
export const DEFAULT_EXIT_CODES = Object.freeze({
  clean: Object.freeze([0]),
  blocking: Object.freeze([1]),
})

/** A per-platform value: a string, or a `{ default, win32?, darwin?, linux? }` map. */
export const PLATFORM_KEYS = Object.freeze(["default", "win32", "darwin", "linux"] as const)
export type PlatformKey = (typeof PLATFORM_KEYS)[number]

/** `extraFiles` entry vocabulary: an artifact kind and a one-level
 *  `<dir>/<name-or-*pattern>` glob under the pipeline dir (baseline
 *  `readExtraFiles`); at most 8 entries per output port. */
export const MAX_EXTRA_FILES = 8
export const SCRIPT_EXTRA_KIND_RE = /^[a-z][a-z0-9-]{0,31}$/u
export const SCRIPT_EXTRA_GLOB_RE = /^(?=[^/]*[A-Za-z0-9_-])[A-Za-z0-9_.-]+\/[A-Za-z0-9_.*-]+$/u

/** Filename-template tokens the engine expands: `{cycle}`, `{vsuffix}`, `{base}`. */
export const FILENAME_TOKENS: readonly string[] = Object.freeze([
  "cycle",
  "vsuffix",
  "base",
] as const)

/** Script ports may declare the agent port types: md/json/void (`any` is engine-only). */
export const SCRIPT_PORT_TYPES = AGENT_PORT_TYPES
export type ScriptPortType = Exclude<PortType, "any">

const CONFIRM_PARAM_TYPES_WIDE: readonly string[] = CONFIRM_PARAM_TYPES

/** Param types a WIRE may set: `command`/`code` are what the card RUNS. */
export const WIRABLE_PARAM_TYPES: readonly string[] = Object.freeze(
  PARAM_TYPES.filter((type) => !CONFIRM_PARAM_TYPES_WIDE.includes(type)),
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

/** A string or a per-platform map with a `default` and any subset of the rest
 *  (baseline `readPlatformValue` — the others are optional). The field list is
 *  built from `PLATFORM_KEYS`, so reader and decode cannot drift. */
const PLATFORM_VALUE_FIELDS = Object.fromEntries(
  PLATFORM_KEYS.map((platform) => [
    platform,
    platform === "default" ? Schema.String : Schema.optional(Schema.String),
  ]),
)

const PlatformMapFields = Schema.Struct(PLATFORM_VALUE_FIELDS)

const PlatformValueSchema = Schema.Union([
  Schema.String,
  Schema.StructWithRest(PlatformMapFields, [Schema.Record(Schema.String, Schema.Unknown)]),
])
export type ScriptPlatformValue = Schema.Schema.Type<typeof PlatformValueSchema>

/** Reserved `await` is refused; the rest is the shared graph port id grammar. */
const ScriptPortIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PORT_ID_RE)),
  Schema.check(Schema.makeFilter((id: string) => id !== AGENT_RESERVED_PORT_ID)),
)

const SCRIPT_PORT_FIELDS = {
  id: ScriptPortIdSchema,
  type: Schema.Literals(SCRIPT_PORT_TYPES),
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
} as const

const ScriptExtraFileFields = Schema.Struct({
  kind: Schema.String.check(Schema.isPattern(SCRIPT_EXTRA_KIND_RE)),
  glob: Schema.String.check(Schema.isPattern(SCRIPT_EXTRA_GLOB_RE)),
})

/** One `extraFiles` entry of a non-void output; the glob may not escape the
 *  pipeline dir (`..`), matching baseline `readExtraFiles`. */
export const ScriptExtraFileSchema = Schema.StructWithRest(ScriptExtraFileFields, [
  Schema.Record(Schema.String, Schema.Unknown),
]).pipe(
  Schema.check(Schema.makeFilter((file: { readonly glob: string }) => !file.glob.includes(".."))),
)
export type ScriptExtraFile = Schema.Schema.Type<typeof ScriptExtraFileSchema>

const ScriptExtraFilesSchema = Schema.Array(ScriptExtraFileSchema).pipe(
  Schema.check(
    Schema.makeFilter((files: ReadonlyArray<unknown>) => files.length <= MAX_EXTRA_FILES),
  ),
)

const ScriptInputPortFields = Schema.Struct({
  ...SCRIPT_PORT_FIELDS,
  required: Schema.optional(Schema.Boolean),
  loop: Schema.optional(Schema.Boolean),
})

const ScriptOutputPortFields = Schema.Struct({
  ...SCRIPT_PORT_FIELDS,
  required: Schema.optional(Schema.Boolean),
  loop: Schema.optional(Schema.Boolean),
  when: Schema.optional(Schema.Literals(AGENT_OUTPUT_WHEN)),
  filename: Schema.optional(Schema.String),
  store: Schema.optional(Schema.Literals(AGENT_OUTPUT_STORES)),
  artifactKind: Schema.optional(Schema.String),
  extraFiles: Schema.optional(ScriptExtraFilesSchema),
})

/** A void output carries no filename, store or extraFiles (baseline `readPortHead`
 *  + `readExtraFiles`), and every side allows at most MAX_PORTS_PER_SIDE. */
const ScriptVoidOutputMatches = Schema.makeFilter(
  (port: Schema.Schema.Type<typeof ScriptOutputPortFields>) =>
    port.type !== "void" ||
    (port.filename === undefined && port.store === undefined && port.extraFiles === undefined),
)

const ScriptPortLimit = Schema.makeFilter(
  (ports: ReadonlyArray<unknown>) => ports.length <= MAX_PORTS_PER_SIDE,
)

const ScriptPortIdsUnique = Schema.makeFilter(
  (ports: ReadonlyArray<{ readonly id: string }>) =>
    new Set(ports.map((port) => port.id)).size === ports.length,
)

/** A declared script input: an agent port minus the prompt-side fields. Unknown
 *  keys survive decode (forward-compatible sidecars). */
export const ScriptInputPortSchema = Schema.StructWithRest(ScriptInputPortFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])

export const ScriptInputPortsSchema = Schema.Array(ScriptInputPortSchema).pipe(
  Schema.check(ScriptPortLimit),
  Schema.check(ScriptPortIdsUnique),
)
export type ScriptInputPort = Schema.Schema.Type<typeof ScriptInputPortSchema>

/** A declared script output (zero outputs is legal). */
export const ScriptOutputPortSchema = Schema.StructWithRest(ScriptOutputPortFields, [
  Schema.Record(Schema.String, Schema.Unknown),
]).pipe(Schema.check(ScriptVoidOutputMatches))

export const ScriptOutputPortsSchema = Schema.Array(ScriptOutputPortSchema).pipe(
  Schema.check(ScriptPortLimit),
  Schema.check(ScriptPortIdsUnique),
)
export type ScriptOutputPort = Schema.Schema.Type<typeof ScriptOutputPortSchema>

const ExitCodeSchema = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 255 })))

/** The normalizer REJECTS non-integers and values outside
 *  [MIN_TIMEOUT_MS, MAX_TIMEOUT_MS] and substitutes `DEFAULT_TIMEOUT_MS`; the
 *  store contract carries the same bounds (a timer delay above 2^31-1 ms fires
 *  after ~1 ms). */
const TimeoutMsSchema = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: MIN_TIMEOUT_MS, maximum: MAX_TIMEOUT_MS })),
)

const ScriptVerdictFields = Schema.Struct({ filename: Schema.String })

const ScriptExitCodesFields = Schema.Struct({
  clean: Schema.Array(ExitCodeSchema),
  blocking: Schema.Array(ExitCodeSchema),
})

/** Params use the bare port-id grammar: baseline `readParams` does not reserve
 *  `await` for a param (only port declarations do). */
const ScriptParamIdSchema = Schema.String.pipe(Schema.check(Schema.isPattern(PORT_ID_RE)))

const ScriptParamFields = Schema.Struct({
  id: ScriptParamIdSchema,
  type: Schema.Literals(PARAM_TYPES),
  required: Schema.optional(Schema.Boolean),
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(Schema.String)),
  language: Schema.optional(Schema.Literals(CODE_LANGUAGES)),
  default: Schema.optional(Schema.Unknown),
})

/** One param declaration. `options` is enum-only and `language` code-only; the
 *  normalizer enforces both, the Schema carries the typed form. */
export const ScriptParamSchema = Schema.StructWithRest(ScriptParamFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptParam = Schema.Schema.Type<typeof ScriptParamSchema>

const ScriptParamLimit = Schema.makeFilter(
  (params: ReadonlyArray<unknown>) => params.length <= MAX_PARAMS,
)

const ScriptParamIdsUnique = Schema.makeFilter(
  (params: ReadonlyArray<{ readonly id: string }>) =>
    new Set(params.map((param) => param.id)).size === params.length,
)

/** Declared params: baseline `readParams` caps the list and requires unique ids,
 *  so the normalized store shape does too. */
export const ScriptParamsSchema = Schema.Array(ScriptParamSchema).pipe(
  Schema.check(ScriptParamLimit),
  Schema.check(ScriptParamIdsUnique),
)

const ScriptVerdictSchema = Schema.StructWithRest(ScriptVerdictFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptVerdict = Schema.Schema.Type<typeof ScriptVerdictSchema>

const ScriptExitCodesSchema = Schema.StructWithRest(ScriptExitCodesFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptExitCodes = Schema.Schema.Type<typeof ScriptExitCodesSchema>

const ScriptPortsConfigFields = Schema.Struct({
  inputs: ScriptInputPortsSchema,
  outputs: ScriptOutputPortsSchema,
})

const ScriptPortsConfigSchema = Schema.StructWithRest(ScriptPortsConfigFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type ScriptPortsConfig = Schema.Schema.Type<typeof ScriptPortsConfigSchema>

/** The normalized script meta. `runtime`/`file`/`command` stay nullable so the
 *  normalizer's best-effort meta on an INVALID sidecar is still representable
 *  (the canonical, error-free shape has them set). Unknown keys survive decode. */
const ScriptMetaFields = Schema.Struct({
  metaVersion: Schema.Literal(2),
  key: Schema.String,
  displayName: Schema.String,
  description: Schema.String,
  color: Schema.Literals(SCRIPT_COLORS),
  icon: Schema.String,
  domain: Schema.String,
  order: Schema.Finite,
  runtime: Schema.NullOr(Schema.Literals(SCRIPT_RUNTIMES)),
  file: Schema.NullOr(PlatformValueSchema),
  command: Schema.NullOr(PlatformValueSchema),
  timeoutMs: TimeoutMsSchema,
  params: ScriptParamsSchema,
  portSummary: Schema.String,
  exitCodes: Schema.optional(ScriptExitCodesSchema),
  verdict: Schema.optional(ScriptVerdictSchema),
  ports: Schema.optional(Schema.Literal("config")),
  defaultPorts: Schema.optional(ScriptPortsConfigSchema),
  inputs: Schema.optional(ScriptInputPortsSchema),
  outputs: Schema.optional(ScriptOutputPortsSchema),
  /** The mock block is baseline-validated by `mockErrors` (output ids/text,
   *  verdict issues); the Schema keeps the raw JSON so unknown keys inside it are
   *  preserved like the ports/params rest records. */
  mock: Schema.optional(Schema.Unknown),
  placeable: Schema.optional(Schema.Literal(false)),
  createdBy: Schema.optional(Schema.String),
  updatedBy: Schema.optional(Schema.String),
})

/** The canonical normalized script sidecar: `normalizeScriptMeta` output shape,
 *  unknown keys preserved. */
export const ScriptMetaSchema = Schema.StructWithRest(ScriptMetaFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])
export type NormalizedScriptMeta = Schema.Schema.Type<typeof ScriptMetaSchema>

/** One param a sidecar declares — the loose shape V22 reads `config.params`
 *  against (the typed wire form is `ScriptParam`). */
export interface ScriptParamDecl {
  readonly id: string
  readonly type: string
  readonly required?: boolean
  readonly options?: readonly string[]
  readonly default?: unknown
}
