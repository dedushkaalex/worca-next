import { CreateRunInputSchema, RunIdSchema, RunNotFound } from "@worca-next/contracts"
import { Run } from "@worca-next/domain"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"

const RunNotFoundResponse = RunNotFound.pipe(HttpApiSchema.status(404))

export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", { payload: CreateRunInputSchema, success: Run }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunIdSchema },
    success: Run,
    error: RunNotFoundResponse,
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(Run) }),
) {}
