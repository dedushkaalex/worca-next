import { AgentRegistry, type AgentRegistrySeed } from "@worca-next/execution"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { getJson, postJson, runsTestApp, scopedAppOf } from "./support.ts"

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
  scripts: [
    {
      key: "report",
      meta: {
        metaVersion: 2,
        key: "report",
        runtime: "node",
        file: "run.mjs",
        inputs: [],
        outputs: [],
      },
    },
  ],
}

const scopedApp = scopedAppOf(() =>
  runsTestApp(undefined, undefined, { registry: AgentRegistry.layerMemory(AGENT_SEED) }),
)

const RawRunSchema = Schema.Struct({
  id: Schema.String,
  prompt: Schema.String,
  status: Schema.String,
  workflowId: Schema.optional(Schema.String),
  projectId: Schema.optional(Schema.String),
  graphSnapshotHash: Schema.optional(Schema.String),
  engine: Schema.optional(Schema.String),
})
const IdSchema = Schema.fromJsonString(
  Schema.Struct({ id: Schema.String, updatedAt: Schema.optional(Schema.String) }),
)
const IssueSchema = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  nodeId: Schema.optional(Schema.String),
})
const EnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({ code: Schema.String, issues: Schema.Array(IssueSchema) }),
)
const RunJson = Schema.fromJsonString(RawRunSchema)
const decodeRun = Schema.decodeUnknownSync(RunJson)
const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeSchema)
const decodeId = Schema.decodeUnknownSync(IdSchema)
const idOf = (body: string) => decodeId(body)

const textOf = (response: Response): Effect.Effect<string> => Effect.promise(() => response.text())

type Issue = { readonly code: string; readonly nodeId?: string | undefined }

const hasIssueCode = (issues: ReadonlyArray<Issue>, code: string): boolean =>
  issues.some((issue) => issue.code === code)

const issueNodeId = (issues: ReadonlyArray<Issue>, code: string): string | undefined =>
  issues.find((issue) => issue.code === code)?.nodeId

const task = { id: "n_task", kind: "task" as const, x: 0, y: 0 }
const end = { id: "n_end", kind: "end" as const, x: 10, y: 0 }
const planner = { id: "n_agent", kind: "agent" as const, key: "planner", x: 5, y: 0 }
const script = { id: "n_script", kind: "script" as const, key: "report", x: 5, y: 0 }

interface WireInput {
  readonly id: string
  readonly from: readonly [node: string, port: string]
  readonly to: readonly [node: string, port: string]
}

const wire = (input: WireInput) => ({
  id: input.id,
  from: { node: input.from[0], port: input.from[1] },
  to: { node: input.to[0], port: input.to[1] },
})

const agentGraph = {
  version: 2,
  nodes: [task, planner, end],
  wires: [
    wire({ id: "w1", from: ["n_task", "task"], to: ["n_agent", "task"] }),
    wire({ id: "w2", from: ["n_agent", "plan"], to: ["n_end", "result"] }),
  ],
}

const scriptGraph = {
  version: 2,
  nodes: [task, script, end],
  wires: [wire({ id: "w1", from: ["n_task", "task"], to: ["n_end", "result"] })],
}

const seedProject = (handler: (request: Request) => Promise<Response>) =>
  Effect.gen(function* () {
    const response = yield* postJson(handler, "/api/projects", {
      name: "Workflow run project",
      workspacePath: `/work/run-${crypto.randomUUID()}`,
    })

    return idOf(yield* textOf(response)).id
  })

interface CreateWorkflowInput {
  readonly handler: (request: Request) => Promise<Response>
  readonly projectId: string
  readonly name: string
  readonly graph: unknown
}

const createWorkflow = (input: CreateWorkflowInput) =>
  postJson(input.handler, `/api/projects/${input.projectId}/workflows`, {
    name: input.name,
    graph: input.graph,
  })

const createRunRequest = (handler: (request: Request) => Promise<Response>, body: unknown) =>
  postJson(handler, "/api/runs", body)

const patchWorkflow = (
  handler: (request: Request) => Promise<Response>,
  id: string,
  body: unknown,
) =>
  Effect.promise(() =>
    handler(
      new Request(`http://localhost/api/workflows/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    ),
  )

const workflowIdOf = (response: Response) => Effect.map(textOf(response), (body) => idOf(body))

layer(Layer.empty)("workflow-run activation (T5.5a)", (test) => {
  test.effect("creates a run from a workflow and freezes the snapshot hash", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app.handler)
      const workflowResponse = yield* createWorkflow({
        handler: app.handler,
        projectId,
        name: "Agent flow",
        graph: agentGraph,
      })
      const workflow = yield* workflowIdOf(workflowResponse)

      assert.strictEqual(workflowResponse.status, 201)

      const runResponse = yield* createRunRequest(app.handler, {
        prompt: "Run the plan",
        mock: true,
        workflowId: workflow.id,
      })
      const run = decodeRun(yield* textOf(runResponse))

      assert.strictEqual(runResponse.status, 201)
      assert.strictEqual(run.workflowId, workflow.id)
      assert.strictEqual(run.projectId, projectId)
      assert.match(run.graphSnapshotHash ?? "", /^[0-9a-f]{64}$/u)
      assert.strictEqual(run.engine, "mock")

      // Changing the workflow GRAPH after create cannot change the frozen hash.
      const patched = yield* patchWorkflow(app.handler, workflow.id, {
        graph: { ...agentGraph, nodes: [task, { ...planner, y: 42 }, end] },
        expectedUpdatedAt: workflow.updatedAt,
      })

      yield* textOf(patched)

      const fetched = yield* getJson(app.handler, `/api/runs/${run.id}`)
      const after = decodeRun(yield* textOf(fetched))

      assert.strictEqual(after.graphSnapshotHash, run.graphSnapshotHash)
      assert.strictEqual(after.workflowId, workflow.id)
    }),
  )

  test.effect("GET /api/runs/:id/steps is an empty read; unknown run is 404", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app.handler)
      const workflowResponse = yield* createWorkflow({
        handler: app.handler,
        projectId,
        name: "Steps flow",
        graph: agentGraph,
      })
      const workflow = yield* workflowIdOf(workflowResponse)
      const runResponse = yield* createRunRequest(app.handler, {
        prompt: "x",
        mock: true,
        workflowId: workflow.id,
      })
      const run = decodeRun(yield* textOf(runResponse))
      const steps = yield* getJson(app.handler, `/api/runs/${run.id}/steps`)

      assert.strictEqual(steps.status, 200)
      assert.deepStrictEqual(JSON.parse(yield* textOf(steps)), [])

      const missing = yield* getJson(app.handler, `/api/runs/${crypto.randomUUID()}/steps`)

      assert.strictEqual(missing.status, 404)
    }),
  )

  test.effect("an unsupported script node is a structured 422 on run create", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app.handler)
      const workflowResponse = yield* createWorkflow({
        handler: app.handler,
        projectId,
        name: "Script flow",
        graph: scriptGraph,
      })

      assert.strictEqual(workflowResponse.status, 201)

      const workflow = yield* workflowIdOf(workflowResponse)
      const response = yield* createRunRequest(app.handler, {
        prompt: "x",
        mock: true,
        workflowId: workflow.id,
      })
      const body = decodeEnvelope(yield* textOf(response))

      assert.strictEqual(response.status, 422)
      assert.strictEqual(body.code, "UNPROCESSABLE")
      assert.isTrue(hasIssueCode(body.issues, "UNSUPPORTED_FEATURE"))
      assert.strictEqual(issueNodeId(body.issues, "UNSUPPORTED_FEATURE"), "n_script")
    }),
  )

  test.effect("missing workflow / project are 404; prompt-only is unchanged", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const missingWorkflow = yield* createRunRequest(app.handler, {
        prompt: "x",
        mock: true,
        workflowId: crypto.randomUUID(),
      })

      assert.strictEqual(missingWorkflow.status, 404)

      const missingProject = yield* createRunRequest(app.handler, {
        prompt: "x",
        mock: true,
        projectId: crypto.randomUUID(),
      })

      assert.strictEqual(missingProject.status, 404)

      const plainResponse = yield* createRunRequest(app.handler, { prompt: "plain", mock: true })
      const plain = decodeRun(yield* textOf(plainResponse))

      assert.isUndefined(plain.workflowId)
      assert.isUndefined(plain.projectId)
      assert.isUndefined(plain.graphSnapshotHash)
    }),
  )
})
