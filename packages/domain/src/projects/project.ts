import {
  ProjectIdSchema,
  type InvalidProjectName,
  type InvalidProjectPath,
  type Project,
  type ProjectId,
} from "@worca-next/contracts"
import { DateTime, Effect, Schema } from "effect"
import { normalizeWorkspacePath, validateProjectName } from "./policy.ts"

const mintProjectId = (): ProjectId => Schema.decodeSync(ProjectIdSchema)(crypto.randomUUID())

export interface NewProjectOptions {
  /** Injected id for stable tests; defaults to a fresh UUID. */
  readonly id?: ProjectId
  /** Injected clock for stable tests; defaults to now. */
  readonly now?: DateTime.Utc
}

/** Build a project from a raw name and workspace path. Pure: the policy lives in
 *  `policy.ts`, the id/clock are injectable, and every refusal is a typed error
 *  in the Effect error channel. */
export const newProject = (
  name: string,
  workspacePath: string,
  options: NewProjectOptions = {},
): Effect.Effect<Project, InvalidProjectName | InvalidProjectPath> =>
  Effect.gen(function* () {
    const cleanName = yield* validateProjectName(name)
    const cleanPath = yield* normalizeWorkspacePath(workspacePath)
    const id = options.id ?? mintProjectId()
    const createdAt = options.now ?? DateTime.nowUnsafe()

    return { id, name: cleanName, workspacePath: cleanPath, createdAt }
  })
