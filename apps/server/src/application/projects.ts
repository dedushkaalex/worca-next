import {
  ProjectNotFound,
  type CreateProjectInput,
  type InvalidProjectNameError,
  type InvalidProjectPathError,
  type ProjectId,
} from "@worca-next/contracts"
import { ProjectsRepository, type MappedSqlError } from "@worca-next/db"
import { newProject, type Project } from "@worca-next/domain"
import { DateTime, Effect, Option } from "effect"
import { ProjectPathConflict } from "./project-path-conflict.ts"
import { storage } from "./storage-defects.ts"

/** The UNIQUE identity-anchor violation, read from the typed SQL failure by its
 *  SQLSTATE + named constraint. */
const isWorkspacePathConflict = (error: MappedSqlError): boolean =>
  error.sqlState === "23505" &&
  "constraint" in error &&
  error.constraint === "projects_workspace_path_key"

/** Create a project through the domain policy, then persist it. A duplicate
 *  canonical path is a typed conflict (409); every other storage failure is a
 *  server defect (500), as for runs. The clock comes from the Effect clock so the
 *  instant is testable. */
export const createProject = (
  input: CreateProjectInput,
): Effect.Effect<
  Project,
  InvalidProjectNameError | InvalidProjectPathError | ProjectPathConflict,
  ProjectsRepository
> =>
  Effect.gen(function* () {
    const repository = yield* ProjectsRepository
    const at = yield* DateTime.now
    const project = yield* newProject(input.name, input.workspacePath, { now: at })

    yield* repository
      .insert(project)
      .pipe(
        Effect.catch((error) =>
          isWorkspacePathConflict(error)
            ? Effect.fail(new ProjectPathConflict({ workspacePath: project.workspacePath }))
            : Effect.die(error),
        ),
      )

    return project
  })

/** Load one project or fail with the typed not-found the API maps to 404. */
export const getProject = (
  id: ProjectId,
): Effect.Effect<Project, ProjectNotFound, ProjectsRepository> =>
  Effect.gen(function* () {
    const repository = yield* ProjectsRepository
    const found = yield* storage(repository.findById(id))

    if (Option.isNone(found)) {
      return yield* new ProjectNotFound({ id })
    }

    return found.value
  })

/** The newest-first list the repository contract defines. */
export const listProjects: Effect.Effect<
  ReadonlyArray<Project>,
  never,
  ProjectsRepository
> = Effect.gen(function* () {
  const repository = yield* ProjectsRepository

  return yield* storage(repository.list)
})

/** Idempotent delete: the repository contract documents a missing project as a
 *  successful no-op, so retries are safe and the endpoint never leaks existence.
 *  The `workflows` FK is `ON DELETE CASCADE`, so project content goes with it. */
export const deleteProject = (id: ProjectId): Effect.Effect<void, never, ProjectsRepository> =>
  Effect.gen(function* () {
    const repository = yield* ProjectsRepository

    yield* storage(repository.delete(id))
  })
