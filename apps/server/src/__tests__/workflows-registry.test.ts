import { AgentRegistry, fromSeed, type AgentRegistrySeed } from "@worca-next/execution"
import type { GraphTemplate } from "@worca-next/contracts"
import { validateGraph, type PortsFn } from "@worca-next/domain"
import { assert, it, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { inspectGraph } from "../application/workflows.ts"
import { postJson, projectsTestApp, scopedAppOf } from "./support.ts"
import { decodeValidation } from "./workflows-harness.ts"

const AGENT_SEED: AgentRegistrySeed = {
  agents: [
    {
      key: "planner",
      body: "# Planner",
      meta: {
        metaVersion: 2,
        key: "planner",
        displayName: "Planner",
        runnerType: "producer",
        inputs: [{ id: "task", type: "md", required: true }],
        outputs: [{ id: "plan", type: "md", filename: "{base}-plan.md" }],
      },
    },
  ],
}

const RegistryLayer = AgentRegistry.layerMemory(AGENT_SEED)

const scopedApp = scopedAppOf(() => projectsTestApp(undefined, RegistryLayer))

const CreatedSchema = Schema.fromJsonString(Schema.Struct({ id: Schema.String }))
const IssueSchema = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  nodeId: Schema.optional(Schema.String),
})
const EnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({ code: Schema.String, issues: Schema.Array(IssueSchema) }),
)
const decodeCreated = Schema.decodeUnknownSync(CreatedSchema)
const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeSchema)

const textOf = (response: Response): Effect.Effect<string> => Effect.promise(() => response.text())

const hasIssueCode = (issues: ReadonlyArray<{ readonly code: string }>, code: string): boolean =>
  issues.some((issue) => issue.code === code)

const issueNodeId = (
  issues: ReadonlyArray<{ readonly code: string; readonly nodeId?: string | undefined }>,
  code: string,
): string | undefined => issues.find((issue) => issue.code === code)?.nodeId

const task = { id: "n_task", kind: "task" as const, x: 0, y: 0 }
const end = { id: "n_end", kind: "end" as const, x: 10, y: 0 }
const planner = { id: "n_agent", kind: "agent" as const, key: "planner", x: 5, y: 0 }
const ghost = { id: "n_agent", kind: "agent" as const, key: "ghost", x: 5, y: 0 }

const wire = (input: {
  readonly id: string
  readonly from: readonly [node: string, port: string]
  readonly to: readonly [node: string, port: string]
}) => ({
  id: input.id,
  from: { node: input.from[0], port: input.from[1] },
  to: { node: input.to[0], port: input.to[1] },
})

const trunk = (agent: typeof planner | typeof ghost): GraphTemplate => ({
  version: 2,
  nodes: [task, agent, end],
  wires: [
    wire({ id: "w1", from: ["n_task", "task"], to: [agent.id, "task"] }),
    wire({
      id: "w2",
      from: [agent.id, agent.key === "planner" ? "plan" : "out"],
      to: ["n_end", "result"],
    }),
  ],
})

const seedProject = (handler: (request: Request) => Promise<Response>) =>
  Effect.gen(function* () {
    const response = yield* postJson(handler, "/api/projects", {
      name: "Registry project",
      workspacePath: `/work/registry-${crypto.randomUUID()}`,
    })
    const text = yield* textOf(response)

    return decodeCreated(text).id
  })

const validate = (handler: (request: Request) => Promise<Response>, graph: GraphTemplate) =>
  postJson(handler, "/api/workflows/validate", { graph })

it.effect("the shared ports resolver equals validateGraph with the same portsFn", () =>
  Effect.gen(function* () {
    const registry = yield* fromSeed(AGENT_SEED)
    const graph = trunk(planner)
    const portsFn: PortsFn = registry.portsFnFor(graph.nodes)
    const inspected = inspectGraph(graph, portsFn).validation

    assert.deepStrictEqual(inspected, validateGraph(graph, portsFn))
  }),
)

layer(Layer.mergeAll(RegistryLayer))("workflow validation with the agent registry", (test) => {
  test.effect("a graph with a seeded agent key validates and creates (201)", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app.handler)

      const validated = yield* validate(app.handler, trunk(planner))
      const validBody = yield* textOf(validated)

      assert.strictEqual(validated.status, 200)
      assert.include(validBody, '"ok":true')

      const created = yield* postJson(app.handler, `/api/projects/${projectId}/workflows`, {
        name: "Registry workflow",
        graph: trunk(planner),
      })

      assert.strictEqual(created.status, 201)
    }),
  )

  test.effect("an unknown agent key is a structured V4 422 on create", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app.handler)
      const response = yield* postJson(app.handler, `/api/projects/${projectId}/workflows`, {
        name: "Ghost workflow",
        graph: trunk(ghost),
      })
      const body = decodeEnvelope(yield* textOf(response))

      assert.strictEqual(response.status, 422)
      assert.strictEqual(body.code, "UNPROCESSABLE")
      assert.isTrue(hasIssueCode(body.issues, "V4"))
      assert.strictEqual(issueNodeId(body.issues, "V4"), "n_agent")
    }),
  )

  test.effect("the validate endpoint reports V4 for an unknown key (200 + issues)", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const response = yield* validate(app.handler, trunk(ghost))
      const body = decodeValidation(yield* textOf(response))

      assert.strictEqual(response.status, 200)
      assert.isFalse(body.ok)
      assert.isTrue(hasIssueCode(body.errors, "V4"))
      assert.strictEqual(issueNodeId(body.errors, "V4"), "n_agent")
    }),
  )

  test.effect("the missing project is still a 404 before graph validation", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const missing = crypto.randomUUID()
      const response = yield* postJson(app.handler, `/api/projects/${missing}/workflows`, {
        name: "Nowhere",
        graph: trunk(planner),
      })

      assert.strictEqual(response.status, 404)
    }),
  )
})
