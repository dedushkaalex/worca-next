import type { RunEventDto } from "@worca-next/contracts"
import { DateTime } from "effect"

export const RUN_EVENT_TYPES = [
  "created",
  "started",
  "status",
  "progress",
  "done",
  "step",
  "artifact",
  "approval",
  "loop",
  "warning",
] as const

export type RunEventType = (typeof RUN_EVENT_TYPES)[number]

export type EventPayload =
  | {
      readonly kind: "step"
      readonly nodeId: string
      readonly nodeExecutionId: string
      readonly stepKind: string
      readonly state: string
      readonly attempt: number
      readonly cycle: number
      readonly message?: string | undefined
    }
  | {
      readonly kind: "artifact"
      readonly artifactId: string
      readonly nodeExecutionId?: string | null | undefined
      readonly artifactKind: string
      readonly byteSize: number
      readonly sha256: string
    }
  | {
      readonly kind: "warning"
      readonly code: string
      readonly message: string
      readonly nodeId?: string | undefined
    }
  | {
      readonly kind: "approval"
      readonly nodeId: string
      readonly question: string
      readonly answer?: string | undefined
    }
  | {
      readonly kind: "loop"
      readonly fromNode: string
      readonly toNode: string
      readonly cycle: number
      readonly maxCycles: number
      readonly decision: string
    }
  | { readonly kind: "other"; readonly summary: string }

export type RunEvent = {
  readonly id: string
  readonly runId: string
  readonly nodeExecutionId: string | undefined
  readonly sequence: number
  readonly type: RunEventType
  readonly occurredAt: Date
  readonly payload: EventPayload
}

const stringField = (payload: Record<string, unknown>, key: string): string | undefined => {
  const value = payload[key]

  return typeof value === "string" ? value : undefined
}

const nullableStringField = (
  payload: Record<string, unknown>,
  key: string,
): string | null | undefined => {
  const value = payload[key]

  return typeof value === "string" || value === null ? value : undefined
}

const numberField = (payload: Record<string, unknown>, key: string): number | undefined => {
  const value = payload[key]

  return typeof value === "number" ? value : undefined
}

/** Unknown payloads stay visible as a short generic summary, never as `[object
 *  Object]` and never as trusted HTML. */
const toStepPayload = (payload: Record<string, unknown>): EventPayload | undefined => {
  const nodeId = stringField(payload, "nodeId")
  const nodeExecutionId = stringField(payload, "nodeExecutionId")
  const state = stringField(payload, "state")

  if (nodeId === undefined || nodeExecutionId === undefined || state === undefined) {
    return undefined
  }

  return {
    kind: "step",
    nodeId,
    nodeExecutionId,
    stepKind: stringField(payload, "kind") ?? "agent",
    state,
    attempt: numberField(payload, "attempt") ?? 1,
    cycle: numberField(payload, "cycle") ?? 0,
    ...(stringField(payload, "message") === undefined
      ? {}
      : { message: stringField(payload, "message") }),
  }
}

const toArtifactPayload = (payload: Record<string, unknown>): EventPayload | undefined => {
  const artifactId = stringField(payload, "artifactId")
  const sha256 = stringField(payload, "sha256")

  if (artifactId === undefined || sha256 === undefined) {
    return undefined
  }

  return {
    kind: "artifact",
    artifactId,
    nodeExecutionId: nullableStringField(payload, "nodeExecutionId") ?? null,
    artifactKind: stringField(payload, "kind") ?? "output",
    byteSize: numberField(payload, "byteSize") ?? 0,
    sha256,
  }
}

const toWarningPayload = (payload: Record<string, unknown>): EventPayload => ({
  kind: "warning",
  code: stringField(payload, "code") ?? "WARNING",
  message: stringField(payload, "message") ?? "Warning",
  ...(stringField(payload, "nodeId") === undefined
    ? {}
    : { nodeId: stringField(payload, "nodeId") }),
})

const toApprovalPayload = (payload: Record<string, unknown>): EventPayload => ({
  kind: "approval",
  nodeId: stringField(payload, "nodeId") ?? "node",
  question: stringField(payload, "question") ?? "Approval requested",
  ...(stringField(payload, "answer") === undefined
    ? {}
    : { answer: stringField(payload, "answer") }),
})

const toLoopPayload = (payload: Record<string, unknown>): EventPayload => ({
  kind: "loop",
  fromNode: stringField(payload, "fromNode") ?? "?",
  toNode: stringField(payload, "toNode") ?? "?",
  cycle: numberField(payload, "cycle") ?? 0,
  maxCycles: numberField(payload, "maxCycles") ?? 0,
  decision: stringField(payload, "decision") ?? "delivered",
})

const toPayload = (type: RunEventType, payload: Record<string, unknown>): EventPayload => {
  if (type === "step") {
    return toStepPayload(payload) ?? { kind: "other", summary: "" }
  }

  if (type === "artifact") {
    return toArtifactPayload(payload) ?? { kind: "other", summary: "" }
  }

  if (type === "warning") {
    return toWarningPayload(payload)
  }

  if (type === "approval") {
    return toApprovalPayload(payload)
  }

  if (type === "loop") {
    return toLoopPayload(payload)
  }

  return { kind: "other", summary: stringField(payload, "message") ?? "" }
}

export const toRunEvent = (dto: RunEventDto): RunEvent => ({
  id: dto.eventId,
  runId: dto.runId,
  nodeExecutionId: dto.nodeExecutionId,
  sequence: dto.sequence,
  type: dto.type,
  occurredAt: DateTime.toDate(dto.occurredAt),
  payload: toPayload(dto.type, dto.payload),
})
