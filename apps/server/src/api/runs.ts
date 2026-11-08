import { CreateRunInputSchema, RunDtoSchema, RunIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { NotFoundEnvelope } from "./errors.ts"

/** The wire shape is `RunDtoSchema`: the domain `Run` is mapped to it in the
 *  handlers, so the API never publishes the storage entity itself. */
export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", {
    payload: CreateRunInputSchema,
    success: RunDtoSchema,
  }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunIdSchema },
    success: RunDtoSchema,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(RunDtoSchema) }),
) {}
