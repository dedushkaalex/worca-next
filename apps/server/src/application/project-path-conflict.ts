import { WorkspacePathSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** The canonical workspace path already belongs to another project (the T2.2
 *  UNIQUE identity anchor). Mapped to `409 CONFLICT` at the API edge. */
export class ProjectPathConflict extends Schema.TaggedError<
  ProjectPathConflict,
  { readonly brand: unique symbol }
>()("ProjectPathConflict", {
  workspacePath: WorkspacePathSchema,
}) {}
