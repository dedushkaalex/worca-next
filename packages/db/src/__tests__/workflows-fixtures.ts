import {
  GraphTemplateSchema,
  ProjectIdSchema,
  normalizeWorkflowTemplate,
  type GraphTemplate,
  type ProjectId,
} from "@worca-next/contracts"
import type { Project } from "@worca-next/domain"
import { DateTime, Layer, Option, Schema } from "effect"
import { dbLiveForTests } from "./db-backend.ts"
import { ProjectsRepository } from "../projects-repository.ts"
import { WorkflowsRepository } from "../workflows-repository.ts"
import {
  WorkflowIdSchema,
  type Workflow,
  type WorkflowDraft,
  type WorkflowId,
} from "../workflows-row.ts"

export const at = (iso: string): DateTime.Utc =>
  Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)

export const fixedProjectId = (value: string): ProjectId =>
  Schema.decodeSync(ProjectIdSchema)(value)

export const fixedWorkflowId = (value: string): WorkflowId =>
  Schema.decodeSync(WorkflowIdSchema)(value)

export const randomWorkflowId = (): WorkflowId => fixedWorkflowId(crypto.randomUUID())

/** A representative saved template with unknown config/session keys (the same
 *  shape the contract tests round-trip). */
export const template: GraphTemplate = Schema.decodeSync(GraphTemplateSchema)({
  version: 2,
  name: "release pipeline",
  nodes: [
    {
      id: "n_task",
      kind: "task",
      x: 0,
      y: 0,
      config: { planStoreSeed: true, futureTunable: { nested: [1, "x", null] } },
    },
    {
      id: "n_agent",
      kind: "agent",
      key: "planner",
      x: 100,
      y: 0,
      config: { session: "s_aaaaaaaa", model: "m", futureFlag: true },
    },
    { id: "n_end", kind: "end", x: 200, y: 0 },
  ],
  wires: [
    {
      id: "w1",
      from: { node: "n_task", port: "task" },
      to: { node: "n_agent", port: "task" },
      config: { futureWireKey: "kept" },
    },
    { id: "w2", from: { node: "n_agent", port: "plan" }, to: { node: "n_end", port: "result" } },
  ],
  sessions: {
    s_bbbbbbbb: { label: "Second", unknownSetting: { keep: 1 } },
    s_aaaaaaaa: { mode: "shared", label: "First" },
  },
} as const)

export const normalizedTemplate = (): GraphTemplate => normalizeWorkflowTemplate(template)

export const projectOf = (id: ProjectId, name: string): Project => ({
  id,
  name,
  workspacePath: `/work/${id}`,
  createdAt: at("2026-01-01T00:00:00.000Z"),
})

export const randomProjectId = (): ProjectId => fixedProjectId(crypto.randomUUID())

export const freshProject = (name = "Project"): Project => projectOf(randomProjectId(), name)

export const draftOf = (input: {
  readonly id: WorkflowId
  readonly projectId: ProjectId
  readonly name: string
  readonly graph: unknown
  readonly createdAt: DateTime.Utc
  readonly updatedAt?: DateTime.Utc
}): WorkflowDraft => ({
  id: input.id,
  projectId: input.projectId,
  name: input.name,
  graph: input.graph,
  createdAt: input.createdAt,
  updatedAt: input.updatedAt ?? input.createdAt,
})

export const idsOf = (workflows: readonly Workflow[]): readonly string[] =>
  workflows.map((workflow) => workflow.id)

export const getOrThrow = <A>(option: Option.Option<A>): A => Option.getOrThrow(option)

export const epochOf = (value: DateTime.Utc): number => DateTime.toEpochMillis(value)

/** Both repositories on one PGlite instance (the migrated schema the workflow
 *  tests share): workflows need projects for the FK. */
export const workflowsDbTestLayer = Layer.mergeAll(
  WorkflowsRepository.layer,
  ProjectsRepository.layer,
).pipe(Layer.provideMerge(dbLiveForTests))
