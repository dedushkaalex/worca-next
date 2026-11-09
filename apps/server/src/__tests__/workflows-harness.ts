import {
  ApiErrorEnvelope,
  GraphTemplateSchema,
  ProjectIdSchema,
  WorkflowIdSchema,
} from "@worca-next/contracts"
import { ArtifactsRepository, ProjectsRepository, RunsRepository } from "@worca-next/db"
import { Effect, Layer, Schema } from "effect"
import { HttpServer } from "effect/http"
import { ProjectsHandlers, RunsHandlers, SystemHandlers, WorkflowsHandlers } from "../handlers.ts"
import { InstanceIdentityLive } from "../identity.ts"
import {
  executionTestLayer,
  outboxTestLayer,
  worktreeTestLayer,
  preflightTestLayer,
  postJson,
  projectsTestApp,
  scopedAppOf,
  workflowsMemoryRuntime,
  agentRegistryMemory,
  artifactStoreMemory,
  stepsMemoryRuntime,
  guardrailTestLayer,
} from "./support.ts"

const RawWorkflowSchema = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  name: Schema.String,
  graph: Schema.Unknown,
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

const IssueWireSchema = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  nodeId: Schema.optional(Schema.String),
  wireId: Schema.optional(Schema.String),
})
const WarningWireSchema = Schema.Struct({ code: Schema.String, message: Schema.String })
const ValidationResultSchema = Schema.Struct({
  ok: Schema.Boolean,
  errors: Schema.Array(IssueWireSchema),
  warnings: Schema.Array(WarningWireSchema),
})

const WorkflowJson = Schema.fromJsonString(RawWorkflowSchema)
const WorkflowsJson = Schema.fromJsonString(Schema.Array(RawWorkflowSchema))
const EnvelopeJson = Schema.fromJsonString(ApiErrorEnvelope)
const ValidationJson = Schema.fromJsonString(ValidationResultSchema)

export const decodeWorkflow = Schema.decodeUnknownSync(WorkflowJson)
export const decodeWorkflows = Schema.decodeUnknownSync(WorkflowsJson)
export const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeJson)
export const decodeValidation = Schema.decodeUnknownSync(ValidationJson)

const task = { id: "n_task", kind: "task" as const, x: 0, y: 0 }
const end = { id: "n_end", kind: "end" as const, x: 10, y: 0 }
const wire = {
  id: "w1",
  from: { node: "n_task", port: "task" },
  to: { node: "n_end", port: "result" },
}
export const VALID_GRAPH = { version: 2, nodes: [task, end], wires: [wire] }
export const V5_GRAPH = {
  ...VALID_GRAPH,
  wires: [
    { id: "w1", from: { node: "n_task", port: "out" }, to: { node: "n_missing", port: "in1" } },
  ],
}
export const V12_GRAPH = {
  version: 2,
  nodes: [task, { id: "n_or", kind: "or", x: 1, y: 1, config: { arity: 1 } }, end],
  wires: [wire],
}

export const TestLayer = Layer.mergeAll(
  SystemHandlers,
  RunsHandlers,
  ProjectsHandlers,
  WorkflowsHandlers,
  HttpServer.layerServices,
).pipe(
  Layer.provide(outboxTestLayer),
  Layer.provide(worktreeTestLayer),
  Layer.provide(executionTestLayer()),
  Layer.provide(guardrailTestLayer),
  Layer.provide(preflightTestLayer()),
  Layer.provideMerge(RunsRepository.layerMemory),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provideMerge(ProjectsRepository.layerMemory),
  Layer.provideMerge(workflowsMemoryRuntime),
  Layer.provide(stepsMemoryRuntime),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(agentRegistryMemory),
  Layer.provide(stepsMemoryRuntime),
  Layer.provide(artifactStoreMemory),
  Layer.provide(ArtifactsRepository.layerMemory),
  Layer.provide(InstanceIdentityLive),
)

export const scopedApp = scopedAppOf(projectsTestApp)

export const seedProject = (app: { readonly handler: (request: Request) => Promise<Response> }) =>
  Effect.gen(function* () {
    const response = yield* postJson(app.handler, "/api/projects", {
      name: "Workflow project",
      workspacePath: `/work/${crypto.randomUUID()}`,
    })
    const body = yield* textOf(response)

    return decodeProjectId(body)
  })

export const textOf = (response: Response): Effect.Effect<string> =>
  Effect.promise(() => response.text())

export const createWorkflowRequest = (input: {
  readonly handler: (request: Request) => Promise<Response>
  readonly projectId: string
  readonly name: string
  readonly graph: unknown
}): Effect.Effect<Response> =>
  postJson(input.handler, `/api/projects/${input.projectId}/workflows`, {
    name: input.name,
    graph: input.graph,
  })

export const createWorkflowAt = (input: {
  readonly handler: (request: Request) => Promise<Response>
  readonly projectId: string
  readonly name: string
  readonly graph: unknown
}) =>
  Effect.gen(function* () {
    const response = yield* createWorkflowRequest(input)
    const body = yield* textOf(response)

    return { response, workflow: response.status === 201 ? decodeWorkflow(body) : undefined }
  })

export const hasWarningCode = (
  warnings: ReadonlyArray<{ readonly code: string }>,
  code: string,
): boolean => warnings.some((warning) => warning.code === code)

const ProjectIdBodySchema = Schema.fromJsonString(Schema.Struct({ id: ProjectIdSchema }))
const decodeProjectIdBody = Schema.decodeSync(ProjectIdBodySchema)
// eslint-disable-next-line effecttsgo/prefer-typed-schema-decoder -- graph comes from the wire as unknown JSON
const decodeValidGraph = Schema.decodeUnknownSync(GraphTemplateSchema)
const decodeProjectIdValue = Schema.decodeSync(ProjectIdSchema)
const decodeWorkflowIdValue = Schema.decodeSync(WorkflowIdSchema)

export const decodeProjectId = (body: string): string => decodeProjectIdBody(body).id

export const decodeValidGraphVersion = (graph: unknown): number => decodeValidGraph(graph).version

export const randomProjectId = (): string => decodeProjectIdValue(crypto.randomUUID())

export const randomWorkflowId = (): string => decodeWorkflowIdValue(crypto.randomUUID())

export const idsOf = (workflows: ReadonlyArray<{ readonly id: string }>): ReadonlyArray<string> =>
  workflows.map((workflow) => workflow.id)

export const patchWorkflow = (
  handler: (request: Request) => Promise<Response>,
  id: string,
  payload: unknown,
): Effect.Effect<Response> =>
  Effect.promise(() =>
    handler(
      new Request(`http://localhost/api/workflows/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    ),
  )

export const deleteWorkflow = (
  handler: (request: Request) => Promise<Response>,
  id: string,
): Effect.Effect<Response> =>
  Effect.promise(() =>
    handler(new Request(`http://localhost/api/workflows/${id}`, { method: "DELETE" })),
  )

export const jsonOf = <A>(response: Response, decode: (value: string) => A): Effect.Effect<A> =>
  Effect.promise(async () => decode(await response.text()))
