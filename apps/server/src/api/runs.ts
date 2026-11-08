import { CreateRunInputSchema, RunIdSchema } from "@worca-next/contracts"
import { Run } from "@worca-next/domain"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { NotFoundEnvelope } from "./errors.ts"

export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", { payload: CreateRunInputSchema, success: Run }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunIdSchema },
    success: Run,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(Run) }),
) {}
