import { Schema } from "effect"
import { MAX_PORTS_PER_SIDE, PORT_ID_RE } from "./graph.ts"

/** Agent meta sidecar v2 — the CORE contract (identity + ports). The baseline's
 *  `src/shared/graph/agent-meta.mjs` is the source of every value below: the
 *  normalizer in the domain package mirrors it, and the sidecar loader/store use
 *  the same vocabulary, so the two can never disagree. Ask forms and the
 *  capability/routing keys that only the registry consumes are T1.6b/later. */

/** Agent keys are a file basename too, so the charset is deliberately narrow. */
export const AGENT_KEY_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u
/** A domain is `kebab-case`: the Agents page groups by it. */
export const AGENT_DOMAIN_RE = /^[a-z][a-z0-9-]{0,31}$/u
/** Every key the baseline sidecar vocabulary knows. Keys outside this set are
 *  preserved by the normalizer and reported — never stripped, like V17's config
 *  rule. The capability/ask/workspace keys are recognized but materialized by
 *  T1.6b/later. */
export const AGENT_META_KEYS: readonly string[] = Object.freeze(
  `agentFile ask asksQuestions color description displayName domain fanOut humanEffort icon inputs
   key metaVersion mockRole needsRepo order outputs placeable progressStage promptHints
   questionsDefault questionsLocked requiresAssets requiresSkills runnerType scope sideEffect
   verdict wantsRequest workspaceFanOut workspaceStrategy workspaceVariantOf`.split(/\s+/u),
)

/** Sort key a sidecar that omits `order` gets (baseline DEFAULT_ORDER). */
export const AGENT_DEFAULT_ORDER = 999
/** The engine synthesizes a type-agnostic `await` gate on every agent node, so
 *  the id is reserved on BOTH sides and no sidecar may declare it. */
export const AGENT_RESERVED_PORT_ID = "await"

export const AGENT_COLORS = ["green", "peach", "red", "blue", "violet", "amber"] as const
export const AGENT_RUNNER_TYPES = ["producer", "verifier", "clarifier"] as const
/** What the agent may write outside its output ports: the worktree or memory. */
export const AGENT_SIDE_EFFECTS = ["code", "memory"] as const
/** The run-progress stage an agent moves the bar into. */
export const AGENT_PROGRESS_STAGES = ["plan", "build", "review"] as const
/** Port types an agent sidecar may declare: `any` is engine-only. */
export const AGENT_PORT_TYPES = ["md", "json", "void"] as const
/** Input renderers. `file` is the default on non-void inputs. */
export const AGENT_INPUT_AS = ["file", "answers", "fix-review", "worktree"] as const
/** `as` values that require a specific port type (file is the non-void default). */
export const AGENT_AS_REQUIRES_TYPE: Readonly<Record<string, string>> = Object.freeze({
  answers: "json",
  "fix-review": "md",
  worktree: "void",
})
export const AGENT_OUTPUT_WHEN = ["always", "blocking", "clean"] as const
export const AGENT_OUTPUT_STORES = ["run", "project"] as const

/** Reserved `await` is refused; the rest is the shared port id grammar. */
const AgentPortIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PORT_ID_RE)),
  Schema.check(Schema.makeFilter((id: string) => id !== AGENT_RESERVED_PORT_ID)),
)

/** Fields every agent port carries; the two sides add their own flags. */
const AGENT_PORT_FIELDS = {
  id: AgentPortIdSchema,
  type: Schema.Literals(AGENT_PORT_TYPES),
} as const

const AgentPortLimit = Schema.makeFilter(
  (ports: ReadonlyArray<unknown>) => ports.length <= MAX_PORTS_PER_SIDE,
)

const AgentPortIdsUnique = Schema.makeFilter(
  (ports: ReadonlyArray<{ readonly id: string }>) =>
    new Set(ports.map((port) => port.id)).size === ports.length,
)

const AgentKeySchema = Schema.String.pipe(Schema.check(Schema.isPattern(AGENT_KEY_RE)))

export const AgentInputPortSchema = Schema.Struct({
  ...AGENT_PORT_FIELDS,
  required: Schema.optional(Schema.Boolean),
  loop: Schema.optional(Schema.Boolean),
  expands: Schema.optional(Schema.Boolean),
  as: Schema.optional(Schema.Literals(AGENT_INPUT_AS)),
})

export const AgentOutputPortSchema = Schema.Struct({
  ...AGENT_PORT_FIELDS,
  when: Schema.optional(Schema.Literals(AGENT_OUTPUT_WHEN)),
  store: Schema.optional(Schema.Literals(AGENT_OUTPUT_STORES)),
})

export const AgentInputPortsSchema = Schema.Array(AgentInputPortSchema).pipe(
  Schema.check(AgentPortLimit),
  Schema.check(AgentPortIdsUnique),
)
export const AgentOutputPortsSchema = Schema.Array(AgentOutputPortSchema).pipe(
  Schema.check(AgentPortLimit),
  Schema.check(AgentPortIdsUnique),
)

export const AgentVerdictSchema = Schema.Struct({ filename: Schema.String })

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
  verdict: Schema.optional(AgentVerdictSchema),
  sideEffect: Schema.optional(Schema.Literals(AGENT_SIDE_EFFECTS)),
  progressStage: Schema.optional(Schema.Literals(AGENT_PROGRESS_STAGES)),
  placeable: Schema.optional(Schema.Literal(false)),
})

/** The core v2 agent meta. Unknown keys are preserved by the record rest (the
 *  normalizer writes them back and warns) — the baseline sidecar round-trip
 *  keeps them, and V17-style unknown keys are ignored, never stripped. */
export const AgentMetaSchema = Schema.StructWithRest(AgentMetaFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])

export type AgentMeta = Schema.Schema.Type<typeof AgentMetaSchema>
export type AgentInputPort = Schema.Schema.Type<typeof AgentInputPortSchema>
export type AgentOutputPort = Schema.Schema.Type<typeof AgentOutputPortSchema>
export type AgentVerdict = Schema.Schema.Type<typeof AgentVerdictSchema>
