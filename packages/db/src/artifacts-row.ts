import { PROJECT_ID_RE, RunIdSchema, type RunId } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { insertRecordOf } from "./rows.ts"

/** An artifact id is UUID-shaped (like project/workflow/step ids). */
export const ArtifactIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(PROJECT_ID_RE)),
  Schema.brand("ArtifactId"),
)
export type ArtifactId = typeof ArtifactIdSchema.Type

/** `sha256` is the lowercase hex digest the storage layer computed; the DB CHECK
 *  mirrors this schema so a mis-encoded hash cannot be stored. */
const Sha256Schema = Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/u)))

/** PGlite/pg hands BIGINT back as a string; both representations decode to a
 *  JS number here, and the DB CHECK keeps it non-negative. */
const ByteSizeSchema = Schema.Union([Schema.Int, Schema.FiniteFromString, Schema.BigInt])

/** The ONE source of the `artifacts` column set and order. */
export const ARTIFACT_FIELDS = {
  id: ArtifactIdSchema,
  run_id: RunIdSchema,
  node_execution_id: Schema.NullOr(Schema.String),
  kind: Schema.NonEmptyString,
  media_type: Schema.NullOr(Schema.String),
  byte_size: ByteSizeSchema,
  sha256: Sha256Schema,
  attempt: Schema.Int,
  storage_ref: Schema.NonEmptyString,
  created_at: Schema.DateTimeUtcFromString,
} as const

export const ARTIFACT_TIMESTAMP_COLUMNS = [
  "created_at",
] as const satisfies readonly (keyof typeof ARTIFACT_FIELDS)[]

export class ArtifactRow extends Schema.Class<ArtifactRow, { readonly brand: unique symbol }>(
  "ArtifactRow",
)(ARTIFACT_FIELDS) {}

/** The domain-facing artifact: metadata only; the bytes live behind
 *  `storageRef` (never in the database). */
export interface Artifact {
  readonly id: ArtifactId
  readonly runId: RunId
  readonly nodeExecutionId: string | null
  readonly kind: string
  readonly mediaType: string | null
  readonly byteSize: number
  readonly sha256: string
  readonly attempt?: number
  readonly storageRef: string
  readonly createdAt: DateTime.Utc
}

export interface ArtifactDraft {
  readonly id: ArtifactId
  readonly runId: RunId
  readonly nodeExecutionId: string | null
  readonly kind: string
  readonly mediaType: string | null
  readonly byteSize: number
  readonly sha256: string
  readonly attempt?: number
  readonly storageRef: string
  readonly createdAt: DateTime.Utc
}

type ArtifactColumn = keyof typeof ARTIFACT_FIELDS

const isArtifactColumn = (value: string): value is ArtifactColumn => value in ARTIFACT_FIELDS

const valuesOf = (draft: ArtifactDraft): Record<ArtifactColumn, unknown> => ({
  id: draft.id,
  run_id: draft.runId,
  node_execution_id: draft.nodeExecutionId,
  kind: draft.kind,
  media_type: draft.mediaType,
  byte_size: draft.byteSize,
  sha256: draft.sha256,
  attempt: draft.attempt ?? 0,
  storage_ref: draft.storageRef,
  created_at: DateTime.formatIso(draft.createdAt),
})

export const insertArtifactRecord = (draft: ArtifactDraft): Record<string, unknown> => {
  const values = valuesOf(draft)

  return insertRecordOf(ARTIFACT_FIELDS, (column) =>
    isArtifactColumn(column) ? values[column] : undefined,
  )
}

/** Newest-first with a stable uuid tie-break (artifact listing contract). */
export const newestFirst = (left: Artifact, right: Artifact): number => {
  const delta = DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt)

  if (delta !== 0) {
    return delta
  }

  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
}
