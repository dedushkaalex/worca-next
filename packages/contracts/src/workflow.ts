import { Schema } from "effect"
import { GraphTemplateSchema, type GraphTemplate } from "./graph.ts"
import { PROJECT_ID_RE, ProjectIdSchema } from "./project.ts"

type Json = Schema.Schema.Type<typeof Schema.Json>

const decodeJson = Schema.decodeUnknownSync(Schema.Json)
const decodeTemplate = Schema.decodeUnknownSync(GraphTemplateSchema)
const encodeTemplate = Schema.encodeUnknownSync(GraphTemplateSchema)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** JSON-canonical value: object keys sorted in every object (the sparse
 *  `sessions` map included), `undefined` object properties dropped, array order
 *  preserved (`undefined` array spots read as JSON's own `null`). Node/wire
 *  arrays are the graph's identity and order, so they are never re-sorted. */
const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((entry) => (entry === undefined ? null : canonicalize(entry)))
  }

  if (!isObject(value)) {
    return value
  }

  const sorted: Record<string, unknown> = {}

  for (const key of Object.keys(value).toSorted()) {
    const entry = value[key]

    if (entry !== undefined) {
      sorted[key] = canonicalize(entry)
    }
  }

  return sorted
}

/** The template's canonical JSON form — the wire shape a save writes, with
 *  unknown config/session-setting keys kept (V17 warns, never strips). */
export const encodeWorkflowTemplate = (template: GraphTemplate): Json =>
  decodeJson(canonicalize(encodeTemplate(template)))

/** Deterministic typed template: the canonical JSON round-tripped through the
 *  contract, so `sessions` keys are sorted, `undefined` is gone and the
 *  node/wire order is untouched. Repeated calls are idempotent. A template the
 *  contract refuses (wrong version, malformed nodes/wires, non-object sessions)
 *  throws the Schema parse error — validation is the boundary's job. */
export const normalizeWorkflowTemplate = (template: unknown): GraphTemplate =>
  decodeTemplate(encodeWorkflowTemplate(decodeTemplate(template)))

/** A workflow id has the same UUID shape as a project id, but its own brand so
 *  the two can never be confused on the wire (promoted from the DB row in
 *  T3.4: the HTTP surface needs the wire type). */
export const WorkflowIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("WorkflowId"),
)
export type WorkflowId = typeof WorkflowIdSchema.Type

/** A workflow label: non-empty; uniqueness is per project (DB constraint). */
export const WorkflowNameSchema = Schema.NonEmptyString
export type WorkflowName = typeof WorkflowNameSchema.Type

/** One graph-validator issue on the wire. Mirrors the domain `Issue` shape
 *  (`code`/`message` plus the optional locations) so a client can point at the
 *  exact node/wire/port/session that needs attention. */
export const GraphIssueSchema = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  nodeId: Schema.optional(Schema.String),
  wireId: Schema.optional(Schema.String),
  wireIds: Schema.optional(Schema.Array(Schema.String)),
  portId: Schema.optional(Schema.String),
  sessionId: Schema.optional(Schema.NullOr(Schema.String)),
  incomplete: Schema.optional(Schema.Boolean),
})
export type GraphIssue = typeof GraphIssueSchema.Type

/** `POST /api/workflows/validate` result: the full validator output, so the
 *  composer can render errors AND warnings without a save attempt. */
export const WorkflowValidationResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  errors: Schema.Array(GraphIssueSchema),
  warnings: Schema.Array(GraphIssueSchema),
})
export type WorkflowValidationResult = typeof WorkflowValidationResultSchema.Type

/** The workflow wire shape: the canonical `GraphTemplate` plus registry metadata. */
export const WorkflowDtoSchema = Schema.Struct({
  id: WorkflowIdSchema,
  projectId: ProjectIdSchema,
  name: WorkflowNameSchema,
  graph: GraphTemplateSchema,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
})
export type WorkflowDto = typeof WorkflowDtoSchema.Type

/** Create input. `graph` is `Unknown` on purpose: an invalid graph must reach
 *  the domain validator and become a structured 422, not a generic wire 400. */
export const CreateWorkflowInputSchema = Schema.Struct({
  name: WorkflowNameSchema,
  graph: Schema.Unknown,
})
export type CreateWorkflowInput = typeof CreateWorkflowInputSchema.Type

/** Patch input: at least one field; `expectedUpdatedAt` is the CAS precondition
 *  (optimistic concurrency, optimistic by the row's `updated_at`). */
export const UpdateWorkflowInputSchema = Schema.Struct({
  name: Schema.optional(WorkflowNameSchema),
  graph: Schema.optional(Schema.Unknown),
  expectedUpdatedAt: Schema.DateTimeUtc,
})
export type UpdateWorkflowInput = typeof UpdateWorkflowInputSchema.Type

/** The 422 body for an invalid graph: the T1.8 envelope plus the structured
 *  validator issues (never a stack, never the raw schema error internals). */
export const WorkflowIssuesEnvelope = Schema.Struct({
  error: Schema.String,
  message: Schema.optional(Schema.String),
  code: Schema.Literal("UNPROCESSABLE"),
  issues: Schema.Array(GraphIssueSchema),
})
export type WorkflowIssuesBody = typeof WorkflowIssuesEnvelope.Type

/** Validation input: the raw graph document (valid or not). */
export const ValidateWorkflowInputSchema = Schema.Struct({
  graph: Schema.Unknown,
})
export type ValidateWorkflowInput = typeof ValidateWorkflowInputSchema.Type
