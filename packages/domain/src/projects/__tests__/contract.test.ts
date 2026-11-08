import {
  CreateProjectInputSchema,
  INVALID_PROJECT_NAME_REASONS,
  INVALID_PROJECT_PATH_REASONS,
  InvalidProjectName,
  InvalidProjectPath,
  PROJECT_DESCRIPTION_MAX,
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  ProjectIdSchema,
  ProjectNotFound,
  ProjectSchema,
  type CreateProjectInput,
  type Project,
  type ProjectId,
} from "@worca-next/contracts"
import { assert, describe, expectTypeOf, it } from "@effect/vitest"
import { Schema } from "effect"

const PROJECT_ID = Schema.decodeSync(ProjectIdSchema)("00000000-0000-4000-8000-000000000001")
const CREATED_AT = Schema.decodeSync(Schema.DateTimeUtcFromString)("2026-11-08T00:00:00.000Z")

const project: Project = {
  id: PROJECT_ID,
  name: "My project",
  workspacePath: "/work/project",
  createdAt: CREATED_AT,
}

const roundTripProject = (value: Project): Project =>
  Schema.decodeSync(ProjectSchema)(Schema.encodeSync(ProjectSchema)(value))

describe("ProjectSchema", () => {
  it("round-trips a project", () => {
    assert.deepStrictEqual(roundTripProject(project), project)
  })

  it("round-trips the optional description", () => {
    const withDescription: Project = { ...project, description: "A demo project" }

    assert.deepStrictEqual(roundTripProject(withDescription), withDescription)
  })

  it("rejects an empty name, an oversized name and an oversized path", () => {
    assert.isFalse(Schema.is(ProjectSchema)({ ...project, name: "" }))
    assert.isFalse(Schema.is(ProjectSchema)({ ...project, name: "a".repeat(PROJECT_NAME_MAX + 1) }))
    assert.isFalse(
      Schema.is(ProjectSchema)({ ...project, workspacePath: `/${"a".repeat(PROJECT_PATH_MAX)}` }),
    )
  })

  it("refuses a malformed project id at the boundary", () => {
    assert.isFalse(Schema.is(ProjectIdSchema)("abc"))
    assert.isFalse(Schema.is(ProjectIdSchema)("00000000-0000-4000-8000-00000000000"))
    assert.isTrue(Schema.is(ProjectIdSchema)("00000000-0000-4000-8000-000000000001"))
  })

  it("keeps the branded id and the input shape at the type level", () => {
    expectTypeOf<Project["id"]>().toEqualTypeOf<ProjectId>()
    expectTypeOf<CreateProjectInput["name"]>().toEqualTypeOf<string>()
    expectTypeOf<CreateProjectInput["workspacePath"]>().toEqualTypeOf<string>()
  })
})

describe("CreateProjectInputSchema", () => {
  it("decodes name/workspacePath and an optional description", () => {
    const input = Schema.decodeSync(CreateProjectInputSchema)({
      name: "Padded",
      workspacePath: "/work/padded",
      description: "why",
    })

    assert.strictEqual(input.name, "Padded")
    assert.strictEqual(input.workspacePath, "/work/padded")
    assert.strictEqual(input.description, "why")
    assert.isUndefined(
      Schema.decodeSync(CreateProjectInputSchema)({ name: "n", workspacePath: "/p" }).description,
    )
  })

  it("rejects empty strings and an oversized description", () => {
    assert.isFalse(Schema.is(CreateProjectInputSchema)({ name: "", workspacePath: "/p" }))
    assert.isFalse(Schema.is(CreateProjectInputSchema)({ name: "n", workspacePath: "" }))
    assert.isFalse(
      Schema.is(CreateProjectInputSchema)({
        name: "n",
        workspacePath: "/p",
        description: "d".repeat(PROJECT_DESCRIPTION_MAX + 1),
      }),
    )
  })
})

describe("project errors", () => {
  it("round-trips the tagged name/path refusals", () => {
    const nameError = new InvalidProjectName({ projectName: "a/b", reason: "path-separator" })
    const pathError = new InvalidProjectPath({ path: "../x", reason: "traversal" })
    const nameDecoded = Schema.decodeSync(InvalidProjectName)(
      Schema.encodeSync(InvalidProjectName)(nameError),
    )
    const pathDecoded = Schema.decodeSync(InvalidProjectPath)(
      Schema.encodeSync(InvalidProjectPath)(pathError),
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
    ])
  })

  it("rejects an unknown reason and round-trips ProjectNotFound", () => {
    assert.isFalse(Schema.is(InvalidProjectPath)({ path: "/x", reason: "somewhere-else" }))

    const notFound = new ProjectNotFound({ id: PROJECT_ID })
    const decoded = Schema.decodeSync(ProjectNotFound)(Schema.encodeSync(ProjectNotFound)(notFound))

    assert.deepStrictEqual(decoded, notFound)
    assert.isTrue(decoded instanceof ProjectNotFound)
  })
})
