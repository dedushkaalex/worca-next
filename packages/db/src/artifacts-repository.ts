import type { RunId } from "@worca-next/contracts"
import { Context, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import {
  ARTIFACT_FIELDS,
  ARTIFACT_TIMESTAMP_COLUMNS,
  ArtifactRow,
  insertArtifactRecord,
  newestFirst,
  type Artifact,
  type ArtifactDraft,
  type ArtifactId,
} from "./artifacts-row.ts"
import {
  decodeRowEffect,
  mapSqlError,
  selectColumnsOf,
  UniqueViolationError,
  type MappedSqlError,
} from "./rows.ts"

const SELECT_COLUMNS = selectColumnsOf(ARTIFACT_FIELDS, new Set(ARTIFACT_TIMESTAMP_COLUMNS))

const toArtifact = (row: ArtifactRow): Artifact => ({
  id: row.id,
  runId: row.run_id,
  nodeExecutionId: row.node_execution_id,
  kind: row.kind,
  mediaType: row.media_type,
  byteSize: typeof row.byte_size === "bigint" ? Number(row.byte_size) : row.byte_size,
  sha256: row.sha256,
  attempt: row.attempt,
  storageRef: row.storage_ref,
  createdAt: row.created_at,
})

const decodeArtifact = (row: unknown): Effect.Effect<Artifact, MappedSqlError> =>
  Effect.map(decodeRowEffect(ArtifactRow, row, "artifacts"), toArtifact)

const decodeArtifacts = (
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<Artifact>, MappedSqlError> =>
  Effect.forEach(rows, (row) => decodeArtifact(row))

/** Artifact metadata registry: the bytes live behind `storage_ref` (the storage
 *  service is T5.2). Append + list/find only; artifacts are immutable. */
export class ArtifactsRepository extends Context.Service<
  ArtifactsRepository,
  {
    readonly insert: (draft: ArtifactDraft) => Effect.Effect<void, MappedSqlError>
    readonly findById: (id: ArtifactId) => Effect.Effect<Option.Option<Artifact>, MappedSqlError>
    readonly listByRun: (runId: RunId) => Effect.Effect<ReadonlyArray<Artifact>, MappedSqlError>
  }
>()("worca-next/db/ArtifactsRepository") {
  static readonly layer = Layer.effect(
    ArtifactsRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const insert = Effect.fn("ArtifactsRepository.insert")((draft: ArtifactDraft) =>
        sql`INSERT INTO artifacts ${sql.insert(insertArtifactRecord(draft))}`.pipe(
          Effect.asVoid,
          Effect.mapError(mapSqlError),
        ),
      )

      const findById = Effect.fn("ArtifactsRepository.findById")((id: ArtifactId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM artifacts WHERE id = ${id}`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap((rows) => {
            const row = rows[0]

            return row === undefined
              ? Effect.succeed(Option.none<Artifact>())
              : Effect.asSome(decodeArtifact(row))
          }),
        ),
      )

      const listByRun = Effect.fn("ArtifactsRepository.listByRun")((runId: RunId) =>
        sql`SELECT ${sql.unsafe(SELECT_COLUMNS)} FROM artifacts
            WHERE run_id = ${runId} ORDER BY created_at DESC, id DESC`.pipe(
          Effect.mapError(mapSqlError),
          Effect.flatMap(decodeArtifacts),
        ),
      )

      return ArtifactsRepository.of({ insert, findById, listByRun })
    }),
  )

  /** In-memory implementation mirroring ordering and primary-key uniqueness;
   *  the FK/CHECKs stay database facts. */
  static readonly layerMemory = Layer.effect(
    ArtifactsRepository,
    Effect.gen(function* () {
      const store = yield* Effect.sync(() => new Map<string, Artifact>())

      const insert = (draft: ArtifactDraft) =>
        store.has(draft.id)
          ? Effect.fail(
              new UniqueViolationError({
                sqlState: "23505",
                constraint: "artifacts_pkey",
                message: `duplicate artifact id ${draft.id}`,
              }),
            )
          : Effect.sync(() => {
              store.set(draft.id, {
                id: draft.id,
                runId: draft.runId,
                nodeExecutionId: draft.nodeExecutionId,
                kind: draft.kind,
                mediaType: draft.mediaType,
                byteSize: draft.byteSize,
                sha256: draft.sha256,
                attempt: draft.attempt ?? 0,
                storageRef: draft.storageRef,
                createdAt: draft.createdAt,
              })
            })

      const findById = (id: ArtifactId) => Effect.sync(() => Option.fromUndefinedOr(store.get(id)))

      const listByRun = (runId: RunId) =>
        Effect.sync(() =>
          [...store.values()].filter((artifact) => artifact.runId === runId).toSorted(newestFirst),
        )

      return ArtifactsRepository.of({ insert, findById, listByRun })
    }),
  )
}
