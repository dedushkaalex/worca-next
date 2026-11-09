import { assert, layer } from "@effect/vitest"
import { getJson, postJson } from "./support.ts"
import { Effect } from "effect"
import {
  V5_GRAPH,
  V12_GRAPH,
  VALID_GRAPH,
  idsOf,
  createWorkflowAt,
  createWorkflowRequest,
  decodeEnvelope,
  decodeValidation,
  decodeWorkflow,
  decodeValidGraphVersion,
  randomProjectId,
  randomWorkflowId,
  decodeWorkflows,
  deleteWorkflow,
  jsonOf,
  patchWorkflow,
  scopedApp,
  seedProject,
  TestLayer,
  textOf,
} from "./workflows-harness.ts"

layer(TestLayer)("workflows API", (test) => {
  test.effect("creates a workflow, lists it and reads it back (201/200, request id)", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const { response, workflow } = yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Release",
        graph: VALID_GRAPH,
      })

      assert.strictEqual(response.status, 201)
      assert.isNotNull(response.headers.get("x-request-id"))
      assert.isDefined(workflow)
      assert.strictEqual(workflow?.name, "Release")
      assert.strictEqual(workflow?.projectId, projectId)
      assert.strictEqual(decodeValidGraphVersion(workflow?.graph), 2)

      const list = yield* getJson(app.handler, `/api/projects/${projectId}/workflows`)
      const listed = yield* jsonOf(list, decodeWorkflows)

      assert.deepStrictEqual(idsOf(listed), [workflow?.id])

      const get = yield* getJson(app.handler, `/api/workflows/${workflow?.id}`)

      assert.strictEqual(get.status, 200)
      assert.deepStrictEqual(yield* jsonOf(get, decodeWorkflow), workflow)
    }),
  )

  test.effect("invalid graphs are refused with structured 422 issues and never persisted", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const cases: readonly { readonly graph: unknown; readonly code: string }[] = [
        { graph: V5_GRAPH, code: "V5" },
        { graph: V12_GRAPH, code: "V12" },
        { graph: null, code: "GRAPH_SHAPE" },
      ]

      for (const { graph, code } of cases) {
        const response = yield* createWorkflowRequest({
          handler: app.handler,
          projectId,
          name: "Bad",
          graph,
        })
        const text = yield* textOf(response)

        assert.strictEqual(response.status, 422, code)
        assert.include(text, '"code":"UNPROCESSABLE"')
        assert.include(text, '"issues"')
        assert.include(text, code)
        assert.isNotNull(response.headers.get("x-request-id"))
      }

      const list = yield* getJson(app.handler, `/api/projects/${projectId}/workflows`)

      assert.deepStrictEqual(yield* jsonOf(list, decodeWorkflows), [])
    }),
  )

  test.effect("the validate endpoint returns errors/warnings without persisting", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const invalid = yield* postJson(app.handler, "/api/workflows/validate", { graph: V5_GRAPH })
      const valid = yield* postJson(app.handler, "/api/workflows/validate", { graph: VALID_GRAPH })

      assert.strictEqual(invalid.status, 200)
      const invalidBody = yield* jsonOf(invalid, decodeValidation)

      assert.isFalse(invalidBody.ok)
      assert.strictEqual(invalidBody.errors[0]?.code, "V5")

      const validBody = yield* jsonOf(valid, decodeValidation)

      assert.isTrue(validBody.ok)
      assert.deepStrictEqual(validBody.errors, [])
      // Registry-aware validation resolves the flow ports, so the old
      // no-ports V15 "unreachable" warning no longer applies to this trunk.
      assert.deepStrictEqual(validBody.warnings, [])
    }),
  )

  test.effect("duplicate names inside one project are 409", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)

      yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Same",
        graph: VALID_GRAPH,
      })

      const duplicate = yield* createWorkflowRequest({
        handler: app.handler,
        projectId,
        name: "Same",
        graph: VALID_GRAPH,
      })
      const body = yield* jsonOf(duplicate, decodeEnvelope)

      assert.strictEqual(duplicate.status, 409)
      assert.strictEqual(body.code, "CONFLICT")
      assert.include(body.message ?? "", "already exists in project")
    }),
  )

  test.effect("PATCH renames with the CAS precondition; a stale revision is 409", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const { workflow } = yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Before",
        graph: VALID_GRAPH,
      })

      assert.isDefined(workflow)

      const patched = yield* patchWorkflow(app.handler, workflow?.id ?? "", {
        name: "After",
        expectedUpdatedAt: workflow?.updatedAt,
      })

      assert.strictEqual(patched.status, 200)
      const patchedBody = yield* jsonOf(patched, decodeWorkflow)

      assert.strictEqual(patchedBody.name, "After")

      const stale = yield* patchWorkflow(app.handler, workflow?.id ?? "", {
        name: "Again",
        expectedUpdatedAt: workflow?.updatedAt,
      })
      const staleBody = yield* jsonOf(stale, decodeEnvelope)

      assert.strictEqual(stale.status, 409)
      assert.include(staleBody.message ?? "", "changed while the request was applied")
    }),
  )

  test.effect("a PATCH with an invalid graph is 422 and does not modify the row", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const { workflow } = yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Keep",
        graph: VALID_GRAPH,
      })
      const patched = yield* patchWorkflow(app.handler, workflow?.id ?? "", {
        graph: V12_GRAPH,
        expectedUpdatedAt: workflow?.updatedAt,
      })

      assert.strictEqual(patched.status, 422)
      assert.include(yield* textOf(patched), "V12")

      const get = yield* getJson(app.handler, `/api/workflows/${workflow?.id}`)

      assert.deepStrictEqual(yield* jsonOf(get, decodeWorkflow), workflow)
    }),
  )

  test.effect("missing project is 404 on create/list; missing workflow is 404 on get", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = randomProjectId()
      const workflowId = randomWorkflowId()

      const create = yield* createWorkflowRequest({
        handler: app.handler,
        projectId,
        name: "Orphan",
        graph: VALID_GRAPH,
      })

      assert.strictEqual(create.status, 404)

      const list = yield* getJson(app.handler, `/api/projects/${projectId}/workflows`)

      assert.strictEqual(list.status, 404)

      const get = yield* getJson(app.handler, `/api/workflows/${workflowId}`)

      assert.strictEqual(get.status, 404)
    }),
  )

  test.effect("DELETE is idempotent (204) and the workflow is gone afterwards", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const { workflow } = yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Delete",
        graph: VALID_GRAPH,
      })

      const deleted = yield* deleteWorkflow(app.handler, workflow?.id ?? "")

      assert.strictEqual(deleted.status, 204)
      assert.strictEqual(yield* textOf(deleted), "")
      assert.isNotNull(deleted.headers.get("x-request-id"))

      const again = yield* deleteWorkflow(app.handler, workflow?.id ?? "")

      assert.strictEqual(again.status, 204)

      const get = yield* getJson(app.handler, `/api/workflows/${workflow?.id}`)

      assert.strictEqual(get.status, 404)
    }),
  )

  test.effect("wire decode failures are 400 payload errors", () =>
    Effect.gen(function* () {
      const app = yield* scopedApp
      const projectId = yield* seedProject(app)
      const missingName = yield* postJson(app.handler, `/api/projects/${projectId}/workflows`, {
        graph: VALID_GRAPH,
      })

      assert.strictEqual(missingName.status, 400)

      const { workflow } = yield* createWorkflowAt({
        handler: app.handler,
        projectId,
        name: "Patched",
        graph: VALID_GRAPH,
      })
      const missingCas = yield* patchWorkflow(app.handler, workflow?.id ?? "", { name: "No CAS" })

      assert.strictEqual(missingCas.status, 400)
    }),
  )
})
