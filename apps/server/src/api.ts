import { Run, RunId } from "@worca-next/domain"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

const Health = Schema.Struct({
  ok: Schema.Literal(true),
  service: Schema.String,
})

export const CreateRunInput = Schema.Struct({
  prompt: Schema.NonEmptyString,
  mock: Schema.optional(Schema.Boolean),
})

export class SystemApi extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/api/health", { success: Health }),
) {}

export class RunsApi extends HttpApiGroup.make("runs").add(
  HttpApiEndpoint.post("create", "/api/runs", { payload: CreateRunInput, success: Run }),
  HttpApiEndpoint.get("getById", "/api/runs/:id", {
    params: { id: RunId },
    success: Schema.NullOr(Run),
  }),
  HttpApiEndpoint.get("list", "/api/runs", { success: Schema.Array(Run) }),
) {}

export class Api extends HttpApi.make("worca-next")
  .add(SystemApi)
  .add(RunsApi)
  .annotateMerge(OpenApi.annotations({ title: "Worca Next API" })) {}
