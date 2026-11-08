import {
  CreateProjectInputSchema,
  INVALID_PROJECT_NAME_REASONS,
  INVALID_PROJECT_PATH_REASONS,
  InvalidProjectNameError,
  InvalidProjectPathError,
  PROJECT_ID_RE,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  ProjectDtoSchema,
  ProjectIdSchema,
  ProjectNameSchema,
  ProjectNotFound,
  WorkspacePathSchema,
  projectTextLength,
  type CreateProjectInput,
  type ProjectDto,
  type ProjectId,
} from "@worca-next/contracts"
import { assert, describe, expectTypeOf, it } from "@effect/vitest"
import { Schema } from "effect"

const PROJECT_ID = Schema.decodeSync(ProjectIdSchema)("00000000-0000-4000-8000-000000000001")
const CREATED_AT = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-11-08T00:00:00.000Z")

const project: ProjectDto = {
  id: PROJECT_ID,
  name: "My project",
  workspacePath: "/work/project",
  createdAt: CREATED_AT,
}

const roundTrip = (value: ProjectDto): ProjectDto =>
  Schema.decodeSync(ProjectDtoSchema)(Schema.encodeSync(ProjectDtoSchema)(value))

describe("ProjectIdSchema", () => {
  it("accepts a UUID and refuses anything else", () => {
    assert.isTrue(Schema.is(ProjectIdSchema)("00000000-0000-4000-8000-000000000001"))
    assert.isFalse(Schema.is(ProjectIdSchema)("abc"))
    assert.isFalse(Schema.is(ProjectIdSchema)("00000000-0000-4000-8000-00000000000"))
    assert.match("00000000-0000-4000-8000-000000000001", PROJECT_ID_RE)
  })

  it("keeps the branded id at the type level", () => {
    expectTypeOf<ProjectDto["id"]>().toEqualTypeOf<ProjectId>()
  })
})

describe("ProjectDtoSchema", () => {
  it("round-trips a project", () => {
    assert.deepStrictEqual(roundTrip(project), project)
  })

  it("bounds names and paths by code points, matching the domain policy", () => {
    const astralName = "😀".repeat(PROJECT_NAME_MAX)
    const astralPath = `/${"😀".repeat(PROJECT_PATH_MAX - 1)}`

    assert.strictEqual(projectTextLength(astralName), PROJECT_NAME_MAX)
    assert.strictEqual(projectTextLength(astralPath), PROJECT_PATH_MAX)
    assert.isTrue(Schema.is(ProjectNameSchema)(astralName))
    assert.isTrue(Schema.is(WorkspacePathSchema)(astralPath))
    assert.isTrue(Schema.is(ProjectDtoSchema)({ ...project, name: astralName }))
    assert.isTrue(Schema.is(ProjectDtoSchema)({ ...project, workspacePath: astralPath }))
  })

  it("rejects an empty, oversized or malformed name/path/id", () => {
    assert.isFalse(Schema.is(ProjectDtoSchema)({ ...project, name: "" }))
    assert.isFalse(
      Schema.is(ProjectDtoSchema)({ ...project, name: "😀".repeat(PROJECT_NAME_MAX + 1) }),
    )
    assert.isFalse(
      Schema.is(ProjectDtoSchema)({ ...project, name: "a".repeat(PROJECT_NAME_MAX + 1) }),
    )
    assert.isFalse(
      Schema.is(ProjectDtoSchema)({
        ...project,
        workspacePath: `/${"a".repeat(PROJECT_PATH_MAX)}`,
      }),
    )
    assert.isFalse(Schema.is(ProjectDtoSchema)({ ...project, id: "abc" }))
  })
})

describe("CreateProjectInputSchema", () => {
  it("decodes name/workspacePath and applies the same bounds", () => {
    const input = Schema.decodeSync(CreateProjectInputSchema)({
      name: "Padded",
      workspacePath: "/work/padded",
    })

    assert.strictEqual(input.name, "Padded")
    assert.strictEqual(input.workspacePath, "/work/padded")
    assert.isFalse(Schema.is(CreateProjectInputSchema)({ name: "", workspacePath: "/p" }))
    assert.isFalse(Schema.is(CreateProjectInputSchema)({ name: "n", workspacePath: "" }))
    assert.isFalse(
      Schema.is(CreateProjectInputSchema)({
        name: "n".repeat(PROJECT_NAME_MAX + 1),
        workspacePath: "/p",
      }),
    )
    assert.isFalse(
      Schema.is(CreateProjectInputSchema)({
        name: "n",
        workspacePath: `/${"p".repeat(PROJECT_PATH_MAX)}`,
      }),
    )
  })

  it("keeps the input shape at the type level", () => {
    expectTypeOf<CreateProjectInput["name"]>().toEqualTypeOf<string>()
    expectTypeOf<CreateProjectInput["workspacePath"]>().toEqualTypeOf<string>()
  })
})

describe("project errors", () => {
  it("round-trips the tagged name/path refusals and their reason unions", () => {
    const nameError = new InvalidProjectNameError({
      projectName: "a/b",
      reason: "path-separator",
    })
    const pathError = new InvalidProjectPathError({ path: "../x", reason: "traversal" })
    const nameDecoded = Schema.decodeSync(InvalidProjectNameError)(
      Schema.encodeSync(InvalidProjectNameError)(nameError),
    )
    const pathDecoded = Schema.decodeSync(InvalidProjectPathError)(
      Schema.encodeSync(InvalidProjectPathError)(pathError),
    )

    assert.deepStrictEqual(nameDecoded, nameError)
    assert.deepStrictEqual(pathDecoded, pathError)
    assert.deepStrictEqual(INVALID_PROJECT_NAME_REASONS, [
      "empty",
      "too-long",
      "path-separator",
      "control-char",
    ])
    assert.deepStrictEqual(INVALID_PROJECT_PATH_REASONS, [
      "empty",
      "too-long",
      "not-absolute",
      "traversal",
      "control-char",
      "device-path",
      "leading-slash",
      "unc-incomplete",
      "windows-segment",
    ])
  })

  it("rejects an unknown reason and round-trips ProjectNotFound", () => {
    assert.isFalse(Schema.is(InvalidProjectPathError)({ path: "/x", reason: "somewhere-else" }))

    const notFound = new ProjectNotFound({ id: PROJECT_ID })
    const decoded = Schema.decodeSync(ProjectNotFound)(Schema.encodeSync(ProjectNotFound)(notFound))

    assert.deepStrictEqual(decoded, notFound)
    assert.isTrue(decoded instanceof ProjectNotFound)
  })
})
