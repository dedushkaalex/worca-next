import type { ArtifactDto, RunEventDto } from "@worca-next/contracts"
import type { DateTime } from "effect"
import { buildArtifactDto, buildEventDto } from "./fixtures"

export type EvidenceTarget = {
  readonly events: Map<string, RunEventDto[]>
  readonly artifacts: Map<string, ArtifactDto[]>
  readonly artifactContent: Map<string, string>
}

const sha = (seed: string): string => seed.repeat(64).slice(0, 64)

const seedEvents = (
  runId: RunEventDto["runId"],
  createdAt: DateTime.Utc,
  target: EvidenceTarget,
): void => {
  target.events.set(runId, [
    buildEventDto({
      runId,
      sequence: 0,
      type: "created",
      payload: { status: "starting" },
      occurredAt: createdAt,
    }),
    buildEventDto({ runId, sequence: 1, type: "started", payload: {}, occurredAt: createdAt }),
    buildEventDto({
      runId,
      sequence: 2,
      type: "step",
      nodeExecutionId: "plan:1",
      payload: {
        nodeId: "plan",
        nodeExecutionId: "plan:1",
        kind: "agent",
        state: "running",
        attempt: 1,
        cycle: 0,
      },
      occurredAt: createdAt,
    }),
  ])
}

const artifactContent = new Map<string, string>([
  ["output", "Build completed.\n"],
  ["verdict", '{"verdict":"pass","score":92}'],
  ["log", "line 1: started\nline 2: done\n"],
  [
    "diff",
    "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,2 @@\n-old line\n+new line\n",
  ],
  ["session", '{"session":"mock","turns":3}'],
])

const seedArtifacts = (
  runId: RunEventDto["runId"],
  createdAt: DateTime.Utc,
  target: EvidenceTarget,
): void => {
  const node = "plan:1"

  const rows: ReadonlyArray<[ArtifactDto["kind"], ArtifactDto["mediaType"], number, string]> = [
    ["output", "text/plain", 21, "a1"],
    ["verdict", "application/json", 18, "a2"],
    ["log", "text/plain", 40, "a3"],
    ["diff", "text/x-diff", 96, "a4"],
    ["session", "application/json", 22, "a5"],
    ["output", "application/octet-stream", 18, "a6"],
  ]

  const artifacts = rows.map(([kind, mediaType, byteSize, seed]) =>
    buildArtifactDto({
      runId,
      nodeExecutionId: kind === "session" ? null : node,
      kind,
      mediaType,
      byteSize,
      sha256: sha(seed),
      createdAt,
    }),
  )

  target.artifacts.set(runId, artifacts)

  artifacts.forEach((artifact, index) => {
    const kind = rows[index]?.[0]

    const content =
      kind === undefined
        ? undefined
        : kind === "output" && index === 5
          ? "binary-placeholder"
          : artifactContent.get(kind)

    if (content !== undefined) {
      target.artifactContent.set(artifact.id, content)
    }
  })
}

export const seedEvidence = (
  runId: RunEventDto["runId"],
  createdAt: DateTime.Utc,
  target: EvidenceTarget,
): void => {
  seedEvents(runId, createdAt, target)
  seedArtifacts(runId, createdAt, target)
}
