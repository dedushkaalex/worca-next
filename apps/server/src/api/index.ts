import { HttpApi, OpenApi } from "effect/http-api"
import { ProjectsApi } from "./projects.ts"
import { RunsApi } from "./runs.ts"
import { SystemApi } from "./system.ts"

export class Api extends HttpApi.make("worca-next")
  .add(SystemApi)
  .add(RunsApi)
  .add(ProjectsApi)
  .annotateMerge(OpenApi.annotations({ title: "Worca Next API" })) {}
