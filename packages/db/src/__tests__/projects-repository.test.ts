import {
  PROJECT_NAME_MAX,
  PROJECT_PATH_MAX,
  ProjectIdSchema,
  type ProjectId,
} from "@worca-next/contracts"
import type { Project } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { dbLiveForTests } from "./db-backend.ts"
import { ProjectWorkspacePathConflict, ProjectsRepository } from "../projects-repository.ts"
import { UnexpectedSqlError, UniqueViolationError, type MappedSqlError } from "../rows.ts"
import { millisOf } from "./sql-error-fixtures.ts"

const DbTestLayer = ProjectsRepository.layer.pipe(Layer.provideMerge(dbLiveForTests))

const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)
const fixedId = (value: string): ProjectId => Schema.decodeSync(ProjectIdSchema)(value)

const OLD_ID = fixedId("11111111-1111-4111-8111-111111111111")
const TIE_LOW_ID = fixedId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const TIE_HIGH_ID = fixedId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
const NEW_ID = fixedId("22222222-2222-4222-8222-222222222222")

const projectOf = (input: {
  readonly id: ProjectId
  readonly name: string
  readonly workspacePath: string
  readonly createdAt: DateTime.Utc
}): Project => input

interface ReadableRepository {
  readonly findById: (id: ProjectId) => Effect.Effect<Option.Option<Project>, MappedSqlError>
  readonly list: Effect.Effect<ReadonlyArray<Project>, MappedSqlError>
}

/** Assert out-of-band rows are rejected as mapped errors, deleting each even
 *  when the assertion throws (the PGlite database is shared by the suite). */
const assertStoredFormRejected = (
  sql: SqlClient.SqlClient,
  repository: ReadableRepository,
  cases: readonly { readonly label: string; readonly name: string; readonly path: string }[],
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const { label, name, path } of cases) {
      const id = fixedId(crypto.randomUUID())

      yield* sql`
        INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
        VALUES (${id}, ${name}, ${path}, now(), now())
      `

      yield* Effect.gen(function* () {
        const failure = yield* Effect.flip(repository.findById(id))

        assert.isTrue(failure instanceof UnexpectedSqlError, label)
      }).pipe(Effect.ensuring(sql`DELETE FROM projects WHERE id = ${id}`.pipe(Effect.orDie)))
    }
  }).pipe(Effect.orDie)

/** `findById` and `list` both surface a shape-violating row as the mapped error
 *  (not a fiber defect); the row is deleted even if an assertion throws. */
const assertBadRowMapped = (
  sql: SqlClient.SqlClient,
  repository: ReadableRepository,
): Effect.Effect<void> => {
  const badId = fixedId(crypto.randomUUID())
  const unique = crypto.randomUUID()

  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
      VALUES (${badId}, '', ${`/work/${unique}`}, now(), now())
    `

    const single = yield* Effect.flip(repository.findById(badId))
    const all = yield* Effect.flip(repository.list)

    assert.isTrue(single instanceof UnexpectedSqlError)
    assert.isTrue(all instanceof UnexpectedSqlError)
  }).pipe(
    Effect.ensuring(sql`DELETE FROM projects WHERE id = ${badId}`.pipe(Effect.orDie)),
    Effect.orDie,
  )
}

interface ListableRepository {
  readonly insert: (
    project: Project,
  ) => Effect.Effect<void, MappedSqlError | ProjectWorkspacePathConflict>
  readonly findById: (id: ProjectId) => Effect.Effect<Option.Option<Project>, MappedSqlError>
  readonly list: Effect.Effect<ReadonlyArray<Project>, MappedSqlError>
  readonly delete: (id: ProjectId) => Effect.Effect<void, MappedSqlError>
}

const idsOf = (projects: readonly Project[]): readonly string[] =>
  projects.map((project) => project.id)

const onlyWithId = (projects: readonly Project[], id: string): readonly Project[] =>
  projects.filter((project) => project.id === id)

/** The ordering contract BOTH implementations share: newest-first by
 *  created_at, then id DESC, as one self-contained four-row set. */
const assertOrderingContract = (
  repository: ListableRepository,
): Effect.Effect<void, MappedSqlError | ProjectWorkspacePathConflict> =>
  Effect.gen(function* () {
    const old = projectOf({
      id: OLD_ID,
      name: "old",
      workspacePath: "/work/old",
      createdAt: at("2026-01-01T00:00:00.000Z"),
    })
    const tieLow = projectOf({
      id: TIE_LOW_ID,
      name: "tie-low",
      workspacePath: "/work/tie-low",
      createdAt: at("2026-01-15T00:00:00.000Z"),
    })
    const tieHigh = projectOf({
      id: TIE_HIGH_ID,
      name: "tie-high",
      workspacePath: "/work/tie-high",
      createdAt: at("2026-01-15T00:00:00.000Z"),
    })
    const fresh = projectOf({
      id: NEW_ID,
      name: "new",
      workspacePath: "/work/new",
      createdAt: at("2026-02-01T00:00:00.000Z"),
    })

    // Deliberately scrambled insertion order.
    for (const project of [tieLow, old, fresh, tieHigh]) {
      yield* repository.insert(project)
    }

    const ours = new Set<string>([NEW_ID, TIE_HIGH_ID, TIE_LOW_ID, OLD_ID])
    const listed = (yield* repository.list).filter((project) => ours.has(project.id))

    assert.deepStrictEqual(idsOf(listed), [NEW_ID, TIE_HIGH_ID, TIE_LOW_ID, OLD_ID])
    assert.deepStrictEqual(
      listed.map((project) => DateTime.toEpochMillis(project.createdAt)),
      [
        DateTime.toEpochMillis(fresh.createdAt),
        DateTime.toEpochMillis(tieHigh.createdAt),
        DateTime.toEpochMillis(tieLow.createdAt),
        DateTime.toEpochMillis(old.createdAt),
      ],
    )
  })

/** The duplicate-id contract BOTH implementations share: the primary key rejects
 *  the second insert with the same typed error. */
const assertDuplicateIdContract = (
  repository: ListableRepository,
): Effect.Effect<void, MappedSqlError | ProjectWorkspacePathConflict> =>
  Effect.gen(function* () {
    const project = freshProject("First")

    yield* repository.insert(project)

    const sameId = projectOf({
      id: project.id,
      name: "Second",
      workspacePath: "/work/another",
      createdAt: at("2026-05-01T00:00:00.000Z"),
    })
    const failure = yield* Effect.flip(repository.insert(sameId)).pipe(Effect.orDie)

    assert.isTrue(failure instanceof UniqueViolationError)

    if (failure instanceof UniqueViolationError) {
      assert.strictEqual(failure.sqlState, "23505")
      assert.strictEqual(failure.constraint, "projects_pkey")
    }
  })

/** A fresh project row per test: the suite shares one PGlite database. */
const freshProject = (name = "Round trip"): Project => {
  const unique = crypto.randomUUID()

  return projectOf({
    id: fixedId(unique),
    name,
    workspacePath: `/work/${unique}`,
    createdAt: at("2026-03-01T00:00:00.000Z"),
  })
}

layer(DbTestLayer)("ProjectsRepository (PGlite)", (it) => {
  it.effect("round-trips every field and mirrors updated_at from created_at", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository
      const sql = yield* SqlClient.SqlClient
      const project = freshProject()

      yield* repository.insert(project)

      const found = Option.getOrThrow(yield* repository.findById(project.id))

      assert.deepStrictEqual(found, project)

      const rows = yield* sql`SELECT created_at, updated_at FROM projects WHERE id = ${project.id}`

      assert.strictEqual(rows.length, 1)
      assert.strictEqual(millisOf(rows[0]?.["updated_at"]), millisOf(rows[0]?.["created_at"]))

      const listed = yield* repository.list

      assert.deepStrictEqual(onlyWithId(listed, project.id), [project])
    }),
  )

  it.effect("returns Option.none for a missing project", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository

      const neverInserted = fixedId(crypto.randomUUID())

      assert.isTrue(Option.isNone(yield* repository.findById(neverInserted)))
    }),
  )

  it.effect("orders newest-first with the id tie-break (SQL)", () =>
    Effect.gen(function* () {
      yield* assertOrderingContract(yield* ProjectsRepository)
    }),
  )

  it.effect("maps a duplicate workspace_path to ProjectWorkspacePathConflict", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository
      const project = freshProject()

      yield* repository.insert(project)

      const duplicate = projectOf({
        id: fixedId("44444444-4444-4444-8444-444444444444"),
        name: "Same folder",
        workspacePath: project.workspacePath,
        createdAt: at("2026-04-01T00:00:00.000Z"),
      })
      const failure = yield* Effect.flip(repository.insert(duplicate))

      assert.isTrue(failure instanceof ProjectWorkspacePathConflict)

      if (failure instanceof ProjectWorkspacePathConflict) {
        assert.strictEqual(failure.workspacePath, project.workspacePath)
      }
    }),
  )

  it.effect("maps a shape-violating row to UnexpectedSqlError instead of a defect", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ProjectsRepository

      yield* assertBadRowMapped(sql, repository)
    }),
  )

  it.effect("maps a duplicate id to UniqueViolationError (projects_pkey, 23505)", () =>
    Effect.gen(function* () {
      yield* assertDuplicateIdContract(yield* ProjectsRepository)
    }),
  )

  it.effect("rejects a row that is not the canonical stored form", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ProjectsRepository
      const cases: readonly {
        readonly label: string
        readonly name: string
        readonly path: string
      }[] = [
        { label: "oversized name", name: "a".repeat(PROJECT_NAME_MAX + 1), path: "/work/bad-name" },
        { label: "blank name", name: "   ", path: "/work/blank-name" },
        { label: "non-canonical name", name: " Padded ", path: "/work/padded" },
        { label: "non-canonical path", name: "Canonical", path: "/work/trailing/" },
        { label: "relative path", name: "Relative", path: "relative/path" },
        { label: "traversal path", name: "Traversal", path: "/work/../escape" },
        {
          label: "oversized path",
          name: "Oversized",
          path: `/${"p".repeat(PROJECT_PATH_MAX)}`,
        },
      ]

      yield* assertStoredFormRejected(sql, repository, cases)
    }),
  )

  it.effect("deletes by id and is idempotent", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository
      const project = freshProject()

      yield* repository.insert(project)
      yield* repository.delete(project.id)

      assert.isTrue(Option.isNone(yield* repository.findById(project.id)))

      yield* repository.delete(project.id)
    }),
  )
})

layer(ProjectsRepository.layerMemory)("ProjectsRepository (memory)", (it) => {
  it.effect("round-trips, deletes and answers Option.none for a missing project", () =>
    Effect.gen(function* () {
      const repository = yield* ProjectsRepository
      const project = freshProject()

      yield* repository.insert(project)

      assert.deepStrictEqual(Option.getOrThrow(yield* repository.findById(project.id)), project)

      yield* repository.delete(project.id)

      assert.isTrue(Option.isNone(yield* repository.findById(project.id)))
      yield* repository.delete(project.id)
    }),
  )

  it.effect("rejects a duplicate id like the SQL primary key (memory)", () =>
    Effect.gen(function* () {
      yield* assertDuplicateIdContract(yield* ProjectsRepository)
    }),
  )

  it.effect("orders newest-first with the id tie-break (memory)", () =>
    Effect.gen(function* () {
      yield* assertOrderingContract(yield* ProjectsRepository)
    }),
  )
})
