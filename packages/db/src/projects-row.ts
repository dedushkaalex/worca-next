import { ProjectIdSchema, ProjectNameSchema, WorkspacePathSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** The ONE source of the `projects` column set and order: the row schema below
 *  and the repository's SELECT/INSERT column lists both derive from it. */
export const PROJECT_FIELDS = {
  id: ProjectIdSchema,
  name: ProjectNameSchema,
  workspace_path: WorkspacePathSchema,
  created_at: Schema.DateTimeUtcFromString,
  updated_at: Schema.DateTimeUtcFromString,
} as const

/** The timestamp columns of the row schema: explicit, so a non-timestamp
 *  `*_at` field or a timestamp without the suffix cannot be misprojected;
 *  `satisfies` keeps every entry a real `PROJECT_FIELDS` key. */
export const PROJECT_TIMESTAMP_COLUMNS = [
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof typeof PROJECT_FIELDS)[]

/** One `projects` row as it leaves SQL: timestamps arrive as ISO strings. */
export class ProjectRow extends Schema.Class<ProjectRow, { readonly brand: unique symbol }>(
  "ProjectRow",
)(PROJECT_FIELDS) {}
