import { RunIdSchema, type RunId } from "@worca-next/contracts"
import { dbLiveForTests } from "./db-backend.ts"
import { Effect, Layer, Option, Schema } from "effect"
import type { DateTime } from "effect"
import type { SqlClient } from "effect/sql"
import { ArtifactsRepository } from "../artifacts-repository.ts"
import { ArtifactIdSchema, type ArtifactDraft, type ArtifactId } from "../artifacts-row.ts"
import { StepsRepository } from "../steps-repository.ts"
import { StepIdSchema, type StepDraft, type StepId, type StepState } from "../steps-row.ts"

/** Both repositories over one PGlite database (FK cascade/unique need real SQL). */
export const stepsArtifactsDbTestLayer = Layer.mergeAll(
  StepsRepository.layer,
  ArtifactsRepository.layer,
).pipe(Layer.provideMerge(dbLiveForTests))

export const at = (iso: string): DateTime.Utc =>
  Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)

export const runId = (label: string): RunId => Schema.decodeSync(RunIdSchema)(label)

export const executionIdsOf = (
  steps: ReadonlyArray<{ readonly nodeExecutionId: string }>,
): ReadonlyArray<string> => steps.map((step) => step.nodeExecutionId)

export const storageRefsOf = (
  artifacts: ReadonlyArray<{ readonly storageRef: string }>,
): ReadonlyArray<string> => artifacts.map((artifact) => artifact.storageRef)

export const getOrThrow = <A>(option: Option.Option<A>): A => {
  if (Option.isNone(option)) {
    throw new Error("expected Some")
  }

  return option.value
}

export const stepId = (value: string): StepId => Schema.decodeSync(StepIdSchema)(value)
export const randomStepId = (): StepId => stepId(crypto.randomUUID())
export const artifactId = (value: string): ArtifactId => Schema.decodeSync(ArtifactIdSchema)(value)
export const randomArtifactId = (): ArtifactId => artifactId(crypto.randomUUID())

/** Insert a minimal run so FK-referencing rows resolve. */
export const insertRun = (sql: SqlClient.SqlClient, id: RunId) =>
  sql`
    INSERT INTO runs (id, prompt, status, created_at, updated_at)
    VALUES (${id}, 'x', 'waiting', now(), now())
  `.pipe(Effect.orDie)

export interface StepInput {
  readonly id?: StepDraft["id"]
  readonly runId: RunId
  readonly nodeExecutionId?: string
  readonly nodeId?: string | null
  readonly state?: StepState
  readonly attempt?: number
  readonly createdAt?: DateTime.Utc
}

export const stepDraft = (input: StepInput): StepDraft => {
  const createdAt = input.createdAt ?? at("2026-01-01T00:00:00.000Z")

  return {
    id: input.id ?? randomStepId(),
    runId: input.runId,
    nodeExecutionId: input.nodeExecutionId ?? "exec-1",
    nodeId: input.nodeId === undefined ? "n_task" : input.nodeId,
    state: input.state ?? "pending",
    attempt: input.attempt ?? 0,
    availableAt: createdAt,
    createdAt,
    updatedAt: createdAt,
  }
}

export interface ArtifactInput {
  readonly id?: ArtifactDraft["id"]
  readonly runId: RunId
  readonly nodeExecutionId?: string | null
  readonly kind?: string
  readonly mediaType?: string | null
  readonly byteSize?: number
  readonly sha256?: string
  readonly storageRef?: string
  readonly createdAt?: DateTime.Utc
}

export const artifactDraft = (input: ArtifactInput): ArtifactDraft => {
  const createdAt = input.createdAt ?? at("2026-01-01T00:00:00.000Z")

  return {
    id: input.id ?? randomArtifactId(),
    runId: input.runId,
    nodeExecutionId: input.nodeExecutionId ?? null,
    kind: input.kind ?? "log",
    mediaType: input.mediaType === undefined ? "text/plain" : input.mediaType,
    byteSize: input.byteSize ?? 42,
    sha256: input.sha256 ?? "a".repeat(64),
    storageRef: input.storageRef ?? "file:///artifacts/log.txt",
    createdAt,
  }
}
