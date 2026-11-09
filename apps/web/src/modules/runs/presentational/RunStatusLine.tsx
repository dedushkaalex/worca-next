import { formatAbsoluteTime, formatClockTime, formatRelativeTime } from "@/common/libs/time-format"
import { RunStatusMark } from "./RunStatusMark"
import type { Run } from "../lib/run"

/** Detail status line: mark + word (the word carries the meaning) and the only
 *  freshness claim the DTO supports, `Updated <relative>`. */
export const RunStatusLine = ({
  run,
  now,
  refreshedAt,
}: {
  readonly run: Run
  readonly now: Date
  readonly refreshedAt: Date
}) => (
  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <RunStatusMark status={run.status} size="heading" />
    <span className="text-meta text-muted-foreground">
      Updated{" "}
      <time dateTime={run.updatedAt.toISOString()} title={formatAbsoluteTime(run.updatedAt)}>
        {formatRelativeTime(run.updatedAt, now)}
      </time>
      <span> · Refreshed at {formatClockTime(refreshedAt)}</span>
    </span>
  </p>
)
