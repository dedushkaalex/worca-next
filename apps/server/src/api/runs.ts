import { CreateRunInputSchema, RunDtoSchema, RunIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConflictEnvelope, NotFoundEnvelope, UnprocessableEnvelope } from "./errors.ts"

/** `201 Created` with the run DTO body. */
const RestCreatedSchema = RunDtoSchema.pipe(HttpApiSchema.status(201))

/** The wire shape is `RunDtoSchema`: the domain `Run` is mapped to it in the
 *  handlers, so the API never publishes the storage entity itself. */

export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", {
    payload: CreateRunInputSchema,
    success: RestCreatedSchema,
    error: UnprocessableEnvelope,
  }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(RunDtoSchema) }),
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
