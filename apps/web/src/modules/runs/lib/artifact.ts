import type { ArtifactDto } from "@worca-next/contracts"
import { DateTime } from "effect"

export const ARTIFACT_KINDS = [
  "task",
  "output",
  "verdict",
  "log",
  "diff",
  "session",
  "approval-feedback",
] as const

export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]

export type Artifact = {
  readonly id: string
  readonly runId: string
  readonly nodeExecutionId: string | null
  readonly kind: ArtifactKind
  readonly mediaType: string | null
  readonly byteSize: number
  readonly sha256: string
  readonly attempt: number
  readonly createdAt: Date
}

export const toArtifact = (dto: ArtifactDto): Artifact => ({
  id: dto.id,
  runId: dto.runId,
  nodeExecutionId: dto.nodeExecutionId,
  kind: dto.kind,
  mediaType: dto.mediaType,
  byteSize: dto.byteSize,
  sha256: dto.sha256,
  attempt: dto.attempt,
  createdAt: DateTime.toDate(dto.createdAt),
})

/** 2 MiB: above this the viewer offers a download instead of fetching text. */
export const ARTIFACT_TEXT_LIMIT = 2 * 1024 * 1024

export const isJsonArtifact = (artifact: Artifact): boolean =>
  artifact.mediaType === "application/json" ||
  artifact.kind === "session" ||
  artifact.kind === "verdict"

export const isDiffArtifact = (artifact: Artifact): boolean =>
  artifact.kind === "diff" || artifact.mediaType === "text/x-diff"

export const isTextArtifact = (artifact: Artifact): boolean =>
  artifact.mediaType?.startsWith("text/") === true ||
  isJsonArtifact(artifact) ||
  isDiffArtifact(artifact)

/** Fetchable text: text-like, within the size guard. */
export const canViewArtifact = (artifact: Artifact): boolean =>
  isTextArtifact(artifact) && artifact.byteSize <= ARTIFACT_TEXT_LIMIT

export const shortSha = (sha256: string): string => sha256.slice(0, 12)

export const artifactPreviewLabel = (artifact: Artifact): string =>
  canViewArtifact(artifact) ? "View" : "Download"

export const artifactMeta = (artifact: Artifact): string =>
  `${artifact.kind} · ${artifact.mediaType ?? "unknown type"} · ${formatBytes(artifact.byteSize)} · ${shortSha(artifact.sha256)}`

export const formatBytes = (byteSize: number): string => {
  if (byteSize < 1024) {
    return `${byteSize} B`
  }

  if (byteSize < 1024 * 1024) {
    return `${(byteSize / 1024).toFixed(1)} KiB`
  }

  return `${(byteSize / (1024 * 1024)).toFixed(1)} MiB`
}

export type ArtifactGroup = {
  readonly nodeExecutionId: string | null
  readonly artifacts: ReadonlyArray<Artifact>
}

/** Group by node execution while keeping the newest-first API order. */
export const groupArtifacts = (
  artifacts: ReadonlyArray<Artifact>,
): ReadonlyArray<ArtifactGroup> => {
  const groups = new Map<string | null, Artifact[]>()

  for (const artifact of artifacts) {
    const bucket = groups.get(artifact.nodeExecutionId) ?? []
    bucket.push(artifact)
    groups.set(artifact.nodeExecutionId, bucket)
  }

  return [...groups.entries()].map(([nodeExecutionId, rows]) => ({
    nodeExecutionId,
    artifacts: rows,
  }))
}
