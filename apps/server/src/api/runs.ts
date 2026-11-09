import {
  CreateRunInputSchema,
  RunDtoSchema,
  RunEventDtoSchema,
  RunEventsQuerySchema,
  RunIdSchema,
  StepDtoSchema,
  WorkflowIssuesEnvelope,
} from "@worca-next/contracts"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { BadRequestEnvelope, ConflictEnvelope, NotFoundEnvelope } from "./errors.ts"

/** `201 Created` with the run DTO body. */
const RestCreatedSchema = RunDtoSchema.pipe(HttpApiSchema.status(201))

/** A run create can be refused by the graph/preflight rules: the 422 carries
 *  the same structured `issues[]` as workflow validation. */
const RunUnprocessableEnvelope = WorkflowIssuesEnvelope.pipe(HttpApiSchema.status(422))

/** The wire shape is `RunDtoSchema`: the domain `Run` is mapped to it in the
 *  handlers, so the API never publishes the storage entity itself. */

export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", {
    payload: CreateRunInputSchema,
    success: RestCreatedSchema,
    error: [RunUnprocessableEnvelope, NotFoundEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(RunDtoSchema) }),
  HttpApiEndpoint.get("steps", "/api/runs/:id/steps", {
    params: { id: RunIdSchema },
    success: Schema.Array(StepDtoSchema),
    error: NotFoundEnvelope,
  }),
  /** Persisted projection events, ascending; `after` is the exclusive cursor. */
  HttpApiEndpoint.get("events", "/api/runs/:id/events", {
    params: { id: RunIdSchema },
    query: RunEventsQuerySchema,
    success: Schema.Array(RunEventDtoSchema),
    error: [NotFoundEnvelope, BadRequestEnvelope],
  }),
  HttpApiEndpoint.post("cancel", "/api/runs/:id/cancel", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: [NotFoundEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.post("pause", "/api/runs/:id/pause", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: [NotFoundEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.post("resume", "/api/runs/:id/resume", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: [NotFoundEnvelope, ConflictEnvelope],
  }),
) {}
