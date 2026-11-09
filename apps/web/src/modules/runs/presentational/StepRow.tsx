import { formatAbsoluteTime, formatDuration, formatRelativeTime } from "@/common/libs/time-format"
import type { Step } from "../lib/step"
import { StepStateMark } from "./StepStateMark"

/** One step row: state, node, attempt/cycle, created/updated and duration. The
 *  wire has no step bookends, so the terminal duration is created → last
 *  transition (docs/api/RUNS.md StepDto). */
export const StepRow = ({ step, now }: { readonly step: Step; readonly now: Date }) => {
  const duration =
    step.state === "pending" || step.state === "running"
      ? undefined
      : formatDuration(step.createdAt, step.updatedAt)

  return (
    <li className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-mono text-body-strong text-foreground">
            {step.nodeId ?? step.nodeExecutionId}
          </span>
          <span className="text-caption text-muted-foreground">
            Attempt {step.attempt}
            {step.cycle > 0 ? ` · Cycle ${step.cycle}` : ""}
          </span>
        </span>
        <StepStateMark state={step.state} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
        <span>
          Created{" "}
          <time dateTime={step.createdAt.toISOString()} title={formatAbsoluteTime(step.createdAt)}>
            {formatRelativeTime(step.createdAt, now)}
          </time>
        </span>
        <span>
          Updated{" "}
          <time dateTime={step.updatedAt.toISOString()} title={formatAbsoluteTime(step.updatedAt)}>
            {formatRelativeTime(step.updatedAt, now)}
          </time>
        </span>
        <span>Duration {duration ?? "—"}</span>
      </div>
    </li>
  )
}
