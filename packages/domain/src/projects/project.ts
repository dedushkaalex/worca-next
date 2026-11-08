import {
  ProjectIdSchema,
  type InvalidProjectNameError,
  type InvalidProjectPathError,
  type ProjectId,
} from "@worca-next/contracts"
import { DateTime, Effect, Schema } from "effect"
import { normalizeWorkspacePath, validateProjectName } from "./policy.ts"

/** The domain entity a project policy produces. The wire shape is the contracts'
 *  `ProjectDtoSchema`; persistence (T2.2) maps this entity to its row. */
export interface Project {
  readonly id: ProjectId
  readonly name: string
  readonly workspacePath: string
  readonly createdAt: DateTime.Utc
}

export interface NewProjectOptions {
  /** Injected id for stable tests; defaults to a fresh UUID. */
  readonly id?: ProjectId
  /** Injected clock for stable tests; defaults to now. */
  readonly now?: DateTime.Utc
}

const mintProjectId = (): ProjectId => Schema.decodeSync(ProjectIdSchema)(crypto.randomUUID())

/** Build a project from a raw name and workspace path. Pure: the policy lives in
 *  `policy.ts`, the id/clock are injectable, and every refusal is a typed error
 *  in the Effect error channel (`InvalidProjectNameError` then
 *  `InvalidProjectPathError`). The default id/clock read the runtime environment,
 *  so callers that need a stable result inject both. */
export const newProject = (
  name: string,
  workspacePath: string,
  options: NewProjectOptions = {},
): Effect.Effect<Project, InvalidProjectNameError | InvalidProjectPathError> =>
  Effect.gen(function* () {
    const cleanName = yield* validateProjectName(name)
    const cleanPath = yield* normalizeWorkspacePath(workspacePath)
    const id = options.id ?? mintProjectId()
    const createdAt = options.now ?? DateTime.nowUnsafe()

    return { id, name: cleanName, workspacePath: cleanPath, createdAt }
  })
