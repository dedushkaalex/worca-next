import {
  GraphTemplateSchema,
  PROJECT_ID_RE,
  ProjectIdSchema,
  type GraphTemplate,
} from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { insertRecordOf } from "./rows.ts"

/** A workflow id has the same UUID shape as a project id. The branded contract
 *  id is promoted to `@worca-next/contracts` with the T3.4 HTTP surface (TODO
 *  recorded there); until then the DB row keeps the brand so a workflow id
 *  cannot be confused with a project id at the repository boundary. */
export const WorkflowIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("WorkflowId"),
)
export type WorkflowId = typeof WorkflowIdSchema.Type

/** The ONE source of the `workflows` column set and order: the row schema below
 *  and the repository's SELECT/INSERT column lists both derive from it. */
export const WORKFLOW_FIELDS = {
  id: WorkflowIdSchema,
  project_id: ProjectIdSchema,
  name: Schema.NonEmptyString,
  graph: GraphTemplateSchema,
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
} as const

/** Explicit timestamp columns (`satisfies` keeps every entry a real field key):
 *  no `*_at` naming heuristic, so a future non-timestamp `*_at` cannot be
 *  misprojected. */
export const WORKFLOW_TIMESTAMP_COLUMNS = [
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof typeof WORKFLOW_FIELDS)[]

/** One `workflows` row as it leaves SQL: timestamps arrive as ISO strings and
 *  `graph` arrives as the parsed JSON document. */
export class WorkflowRow extends Schema.Class<WorkflowRow, { readonly brand: unique symbol }>(
  "WorkflowRow",
)(WORKFLOW_FIELDS) {}

/** The domain-facing workflow: `graph` is the typed `GraphTemplate`, timestamps
 *  are `DateTime.Utc`. */
export interface Workflow {
  readonly id: WorkflowId
  readonly projectId: typeof ProjectIdSchema.Type
  readonly name: string
  readonly graph: GraphTemplate
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

/** What a caller writes: the graph is `unknown` so the repository validates it
 *  against the contract (an invalid graph is a typed error, not a caller cast
 *  that crashes inside SQL encoding). */
export interface WorkflowDraft {
  readonly id: WorkflowId
  readonly projectId: typeof ProjectIdSchema.Type
  readonly name: string
  readonly graph: unknown
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

type WorkflowColumn = keyof typeof WORKFLOW_FIELDS

const isWorkflowColumn = (value: string): value is WorkflowColumn => value in WORKFLOW_FIELDS

const valueOf = (column: WorkflowColumn, draft: WorkflowDraft, graph: unknown): unknown => {
  switch (column) {
    case "id":
      return draft.id
    case "project_id":
      return draft.projectId
    case "name":
      return draft.name
    case "graph":
      return graph
    case "created_at":
      return DateTime.formatIso(draft.createdAt)
    case "updated_at":
      return DateTime.formatIso(draft.updatedAt)
    default: {
      const exhausted: never = column

      return exhausted
    }
  }
}

/** One bound value per row-schema column; `sql.insert` derives the column list
 *  and placeholders from this record, so schema and statement cannot drift. The
 *  caller passes already-validated name/graph/timestamps. */
export const insertRecord = (draft: WorkflowDraft, graph: unknown): Record<string, unknown> =>
  insertRecordOf(WORKFLOW_FIELDS, (column) =>
    isWorkflowColumn(column) ? valueOf(column, draft, graph) : undefined,
  )
