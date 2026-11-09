import { formatAbsoluteTime, formatRelativeTime } from "@/common/libs/time-format"
import type { EventPayload, RunEvent } from "../lib/run-event"
import { StepStateMark } from "./StepStateMark"
import type { StepState } from "../lib/step"
import { STEP_STATES } from "../lib/step"

const isStepState = (value: string): value is StepState =>
  (STEP_STATES as ReadonlyArray<string>).includes(value)

const payloadSummary = (payload: EventPayload): string => {
  if (payload.kind === "step") {
    return `${payload.nodeId} · attempt ${payload.attempt} · cycle ${payload.cycle}`
  }

  if (payload.kind === "artifact") {
    return `${payload.artifactKind} · ${payload.sha256.slice(0, 12)} · ${payload.byteSize} B`
  }

  if (payload.kind === "warning") {
    return `${payload.code}: ${payload.message}`
  }

  if (payload.kind === "approval") {
    return `${payload.nodeId}: ${payload.question}${payload.answer === undefined ? "" : ` → ${payload.answer}`}`
  }

  if (payload.kind === "loop") {
    return `${payload.fromNode} → ${payload.toNode} · cycle ${payload.cycle}/${payload.maxCycles} (${payload.decision})`
  }

  return payload.summary
}

/** One timeline event: sequence, type, local payload summary, relative time. */
export const EventRow = ({ event, now }: { readonly event: RunEvent; readonly now: Date }) => (
  <li className="flex flex-col gap-1 border-b border-border py-2 last:border-b-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-2">
        <span className="text-caption tabular-nums text-muted-foreground">#{event.sequence}</span>
        <span className="text-body-strong text-foreground">{event.type}</span>
        {event.payload.kind === "step" && isStepState(event.payload.state) ? (
          <StepStateMark state={event.payload.state} />
        ) : null}
        {event.payload.kind === "warning" ? (
          <span className="text-body-strong text-status-danger-ink">warning</span>
        ) : null}
      </span>
      <time
        dateTime={event.occurredAt.toISOString()}
        title={formatAbsoluteTime(event.occurredAt)}
        className="text-caption text-muted-foreground"
      >
        {formatRelativeTime(event.occurredAt, now)}
      </time>
    </div>
    <p className="text-meta text-muted-foreground">{payloadSummary(event.payload)}</p>
  </li>
)
