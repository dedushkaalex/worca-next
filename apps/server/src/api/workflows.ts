import {
  CreateWorkflowInputSchema,
  ProjectIdSchema,
  UpdateWorkflowInputSchema,
  ValidateWorkflowInputSchema,
  WorkflowDtoSchema,
  WorkflowIdSchema,
  WorkflowIssuesEnvelope,
  WorkflowValidationResultSchema,
} from "@worca-next/contracts"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConflictEnvelope, NotFoundEnvelope } from "./errors.ts"

/** `201 Created` with the workflow DTO. */
const WorkflowCreatedSchema = WorkflowDtoSchema.pipe(HttpApiSchema.status(201))

/** `204 No Content` for the idempotent delete. */
const WorkflowDeletedSchema = HttpApiSchema.NoContent

/** The 422 envelope: T1.8 body + the structured graph issues. */
const WorkflowUnprocessableEnvelope = WorkflowIssuesEnvelope.pipe(HttpApiSchema.status(422))

/** Workflows are project-scoped content: create/list live under the project,
 *  item reads/edits/deletes are top-level (the id is globally unique). The
 *  validator endpoint is persistence-free, so the composer can check a draft
 *  without creating it. */
export class WorkflowsApi extends HttpApiGroup.make("workflows").add(
  HttpApiEndpoint.post("create", "/api/projects/:projectId/workflows", {
    params: { projectId: ProjectIdSchema },
    payload: CreateWorkflowInputSchema,
    success: WorkflowCreatedSchema,
    error: [WorkflowUnprocessableEnvelope, NotFoundEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.get("list", "/api/projects/:projectId/workflows", {
    params: { projectId: ProjectIdSchema },
    success: Schema.Array(WorkflowDtoSchema),
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.get("getById", "/api/workflows/:id", {
    params: { id: WorkflowIdSchema },
    success: WorkflowDtoSchema,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.patch("update", "/api/workflows/:id", {
    params: { id: WorkflowIdSchema },
    payload: UpdateWorkflowInputSchema,
    success: WorkflowDtoSchema,
    error: [WorkflowUnprocessableEnvelope, NotFoundEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.delete("delete", "/api/workflows/:id", {
    params: { id: WorkflowIdSchema },
    success: WorkflowDeletedSchema,
  }),
  HttpApiEndpoint.post("validate", "/api/workflows/validate", {
    payload: ValidateWorkflowInputSchema,
    success: WorkflowValidationResultSchema,
  }),
) {}
