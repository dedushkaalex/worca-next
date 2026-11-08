import { Schema } from "effect"
import { AskFormsSchema } from "./forms.ts"
import {
  AWAIT_PORT_ID,
  MAX_PORTS_PER_SIDE,
  OUTPUT_WHEN,
  PORT_ID_RE,
  PORT_TYPES,
  PortSchema,
  type PortType,
} from "./graph.ts"

/** Agent meta sidecar v2 — the CORE contract (identity + ports). Every value
 *  below is the baseline `src/shared/graph/agent-meta.mjs` vocabulary; the
 *  domain normalizer mirrors the baseline sidecar RULES (defaults, error
 *  messages, warnings) on the same vocabulary. This module is the SHAPE gate
 *  (types, enums, id grammar, limits, cross-field `as`/void rules); presence
 *  rules the sidecar normalizer owns (e.g. a non-void output filename being
 *  required) are not yet enforced here — see the PR's deferred list. Ask forms
 *  and the capability/routing keys are T1.6b/later. */

/** Agent keys are a file basename too, so the charset is deliberately narrow. */
export const AGENT_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u
/** A domain is `kebab-case`: the Agents page groups by it. */
export const AGENT_DOMAIN_RE = /^[a-z][a-z0-9-]{0,31}$/u
/** Every key the baseline sidecar vocabulary knows. Keys outside this set are
 *  truly unknown: the normalizer warns and preserves them. Known-but-deferred
 *  keys are recognized but not materialized by T1.6a — they are preserved
 *  verbatim (never dropped, never warned about). */
export const AGENT_META_KEYS: readonly string[] = Object.freeze(
  `agentFile ask asksQuestions color description displayName domain fanOut humanEffort icon inputs
   key metaVersion mockRole needsRepo order outputs placeable progressStage promptHints
   questionsDefault questionsLocked requiresAssets requiresSkills runnerType scope sideEffect
   verdict wantsRequest workspaceFanOut workspaceStrategy workspaceVariantOf`.split(/\s+/u),
)
/** The keys `AgentMetaSchema` itself materializes. Everything else in
 *  `AGENT_META_KEYS` is known-but-deferred and the normalizer preserves it. */
export const AGENT_MODELED_META_KEYS: readonly string[] = Object.freeze([
  "ask",
  "color",
  "description",
  "displayName",
  "domain",
  "inputs",
  "key",
  "metaVersion",
  "order",
  "outputs",
  "placeable",
  "portSummary",
  "progressStage",
  "runnerType",
  "sideEffect",
  "verdict",
])

/** Sort key a sidecar that omits `order` gets (baseline DEFAULT_ORDER). */
export const AGENT_DEFAULT_ORDER = 999
/** The engine synthesizes a type-agnostic `await` gate on every agent node, so
 *  the id is reserved on BOTH sides and no sidecar may declare it. */
export const AGENT_RESERVED_PORT_ID = AWAIT_PORT_ID

export const AGENT_COLORS = ["green", "peach", "red", "blue", "violet", "amber"] as const
export const AGENT_RUNNER_TYPES = ["producer", "verifier", "clarifier"] as const
/** What the agent may write outside its output ports: the worktree or memory. */
export const AGENT_SIDE_EFFECTS = ["code", "memory"] as const
/** The run-progress stage an agent moves the bar into. */
export const AGENT_PROGRESS_STAGES = ["plan", "build", "review"] as const
/** Port types an agent sidecar may declare: the graph vocabulary minus the
 *  engine-only `any`. */
export const AGENT_PORT_TYPES = PORT_TYPES.filter(
  (type): type is Exclude<PortType, "any"> => type !== "any",
)
/** Input renderers. `file` is the default on non-void inputs. */
export const AGENT_INPUT_AS = ["file", "answers", "fix-review", "worktree"] as const
/** `as` values that require a specific port type (file is the non-void default). */
export const AGENT_AS_REQUIRES_TYPE: Readonly<Record<string, PortType>> = Object.freeze({
  answers: "json",
  "fix-review": "md",
  worktree: "void",
})
export const AGENT_OUTPUT_WHEN = OUTPUT_WHEN
export const AGENT_OUTPUT_STORES = ["run", "project"] as const

/** Reserved `await` is refused; the rest is the shared graph port id grammar. */
const AgentPortIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PORT_ID_RE)),
  Schema.check(Schema.makeFilter((id: string) => id !== AGENT_RESERVED_PORT_ID)),
)

/** The parts every agent port shares with the graph port grammar. */
const AGENT_PORT_FIELDS = {
  id: AgentPortIdSchema,
  type: Schema.Literals(AGENT_PORT_TYPES),
  label: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
} as const

const AgentInputPortFields = Schema.Struct({
  ...AGENT_PORT_FIELDS,
  required: PortSchema.fields.required,
  loop: PortSchema.fields.loop,
  expands: PortSchema.fields.expands,
  as: Schema.optional(Schema.Literals(AGENT_INPUT_AS)),
})

const AgentOutputPortFields = Schema.Struct({
  ...AGENT_PORT_FIELDS,
  when: Schema.optional(Schema.Literals(AGENT_OUTPUT_WHEN)),
  store: Schema.optional(Schema.Literals(AGENT_OUTPUT_STORES)),
  filename: Schema.optional(Schema.String),
})

type AgentInputPortShape = Schema.Schema.Type<typeof AgentInputPortFields>
type AgentOutputPortShape = Schema.Schema.Type<typeof AgentOutputPortFields>

/** `as` renders a specific type: `file` needs non-void, the rest comes from
 *  the baseline requirement table. */
const AgentAsMatches = Schema.makeFilter(
  (port: AgentInputPortShape): boolean =>
    port.as === undefined ||
    (port.as === "file" ? port.type !== "void" : AGENT_AS_REQUIRES_TYPE[port.as] === port.type),
)

/** A void port carries no filename or store (baseline readPortHead). */
const AgentVoidOutputMatches = Schema.makeFilter(
  (port: AgentOutputPortShape): boolean =>
    port.type !== "void" || (port.filename === undefined && port.store === undefined),
)

const AgentPortLimit = Schema.makeFilter(
  (ports: ReadonlyArray<unknown>) => ports.length <= MAX_PORTS_PER_SIDE,
)

const AgentPortIdsUnique = Schema.makeFilter(
  (ports: ReadonlyArray<{ readonly id: string }>) =>
    new Set(ports.map((port) => port.id)).size === ports.length,
)

const AgentKeySchema = Schema.String.pipe(Schema.check(Schema.isPattern(AGENT_KEY_RE)))

export const AgentInputPortSchema = AgentInputPortFields.pipe(Schema.check(AgentAsMatches))

export const AgentOutputPortSchema = AgentOutputPortFields.pipe(
  Schema.check(AgentVoidOutputMatches),
)

export const AgentInputPortsSchema = Schema.Array(AgentInputPortSchema).pipe(
  Schema.check(AgentPortLimit),
  Schema.check(AgentPortIdsUnique),
)
export const AgentOutputPortsSchema = Schema.Array(AgentOutputPortSchema).pipe(
  Schema.check(AgentPortLimit),
  Schema.check(AgentPortIdsUnique),
)

/** The verdict filename is a plain basename (baseline `readVerdict`). */
const AgentVerdictFilenameSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (filename: string) =>
        filename.trim() !== "" && !/[\\/]/u.test(filename) && !filename.includes(".."),
    ),
  ),
)

export const AgentVerdictSchema = Schema.Struct({ filename: AgentVerdictFilenameSchema })

/** The core fields; the exported schema adds the preserved-unknown record rest. */
const AgentMetaFields = Schema.Struct({
  metaVersion: Schema.Literal(2),
  key: AgentKeySchema,
  displayName: Schema.String,
  description: Schema.String,
  color: Schema.Literals(AGENT_COLORS),
  domain: Schema.String,
  order: Schema.Finite,
  runnerType: Schema.Literals(AGENT_RUNNER_TYPES),
  inputs: AgentInputPortsSchema,
  outputs: AgentOutputPortsSchema,
  portSummary: Schema.String,
  ask: Schema.optional(AskFormsSchema),
  verdict: Schema.optional(AgentVerdictSchema),
  sideEffect: Schema.optional(Schema.Literals(AGENT_SIDE_EFFECTS)),
  progressStage: Schema.optional(Schema.Literals(AGENT_PROGRESS_STAGES)),
  placeable: Schema.optional(Schema.Literal(false)),
})

/** The core v2 agent meta. Unknown keys (including the known-but-deferred
 *  baseline keys) are preserved by the record rest: the normalizer writes them
 *  back, warns only about truly unknown ones, and never strips either. */
export const AgentMetaSchema = Schema.StructWithRest(AgentMetaFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])

export type AgentMeta = Schema.Schema.Type<typeof AgentMetaSchema>
export type AgentInputPort = Schema.Schema.Type<typeof AgentInputPortSchema>
export type AgentOutputPort = Schema.Schema.Type<typeof AgentOutputPortSchema>
export type AgentVerdict = Schema.Schema.Type<typeof AgentVerdictSchema>
