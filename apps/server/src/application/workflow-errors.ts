/* eslint-disable max-classes-per-file -- one module owns the workflow use-case failure vocabulary */
import { GraphIssueSchema, ProjectIdSchema, WorkflowIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"

/** A workflow id that is not in the registry → 404. */
export class WorkflowNotFound extends Schema.TaggedError<
  WorkflowNotFound,
  { readonly brand: unique symbol }
>()("WorkflowNotFound", {
  id: WorkflowIdSchema,
}) {}

/** A workflow name already used inside the project (`workflows_project_name_key`) → 409. */
export class WorkflowNameConflict extends Schema.TaggedError<
  WorkflowNameConflict,
  { readonly brand: unique symbol }
>()("WorkflowNameConflict", {
  projectId: ProjectIdSchema,
  workflowName: Schema.String,
}) {}

/** The CAS `expectedUpdatedAt` no longer matches the stored row → 409. */
export class WorkflowStale extends Schema.TaggedError<
  WorkflowStale,
  { readonly brand: unique symbol }
>()("WorkflowStale", {
  id: WorkflowIdSchema,
}) {}

/** The graph validator refused the document → 422 with the structured issues. */
export class WorkflowGraphInvalid extends Schema.TaggedError<
  WorkflowGraphInvalid,
  { readonly brand: unique symbol }
>()("WorkflowGraphInvalid", {
  issues: Schema.Array(GraphIssueSchema),
}) {}
