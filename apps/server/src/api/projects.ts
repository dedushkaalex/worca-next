import { CreateProjectInputSchema, ProjectDtoSchema, ProjectIdSchema } from "@worca-next/contracts"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConflictEnvelope, NotFoundEnvelope, UnprocessableEnvelope } from "./errors.ts"

/** `201 Created` with the created project DTO. */
const ProjectCreatedSchema = ProjectDtoSchema.pipe(HttpApiSchema.status(201))

/** `204 No Content` for an idempotent delete (no body, no fake payload). */
const ProjectDeletedSchema = HttpApiSchema.NoContent

/** The projects surface: the domain policy is the authority for name/path, so
 *  policy refusals are typed 422s (with the exact reason in the message) and a
 *  duplicate canonical path is 409 (the UNIQUE identity anchor from T2.2). */
export class ProjectsApi extends HttpApiGroup.make("projects").add(
  HttpApiEndpoint.post("create", "/api/projects", {
    payload: CreateProjectInputSchema,
    success: ProjectCreatedSchema,
    error: [UnprocessableEnvelope, ConflictEnvelope],
  }),
  HttpApiEndpoint.get("list", "/api/projects", { success: Schema.Array(ProjectDtoSchema) }),
  HttpApiEndpoint.get("getById", "/api/projects/:id", {
    params: { id: ProjectIdSchema },
    success: ProjectDtoSchema,
    error: NotFoundEnvelope,
  }),
  HttpApiEndpoint.delete("delete", "/api/projects/:id", {
    params: { id: ProjectIdSchema },
    success: ProjectDeletedSchema,
  }),
) {}
