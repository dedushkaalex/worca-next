import { RunIdSchema } from "./run.ts"
import { Schema } from "effect"

/** Artifact ids are UUID-shaped (same rule as projects/workflows/steps). */
export const ARTIFACT_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

/** Branded artifact id so the wire/API layer cannot confuse it with a run id. */
export const ArtifactIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(ARTIFACT_ID_RE)),
  Schema.brand("ArtifactId"),
)
export type ArtifactId = typeof ArtifactIdSchema.Type

/** The artifact kinds the M2 executor/channel can produce (spec §9). */
export const ARTIFACT_KINDS = Object.freeze([
  "task",
  "output",
  "verdict",
  "log",
  "diff",
  "session",
  "approval-feedback",
] as const)
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]

/** The wire shape of one artifact: metadata only. `storageRef` is storage
 *  internals and never leaves the server (content is served by the content
 *  endpoint). */
export const ArtifactDtoSchema = Schema.Struct({
  id: ArtifactIdSchema,
  runId: RunIdSchema,
  nodeExecutionId: Schema.NullOr(Schema.String),
  kind: Schema.Literals(ARTIFACT_KINDS),
  mediaType: Schema.NullOr(Schema.String),
  byteSize: Schema.Finite,
  sha256: Schema.String,
  attempt: Schema.Int,
  createdAt: Schema.DateTimeUtc,
})
export type ArtifactDto = typeof ArtifactDtoSchema.Type
