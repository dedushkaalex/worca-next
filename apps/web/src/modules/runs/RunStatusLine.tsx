import { formatRelativeTime } from "@/common/libs/time-format"
import { RunStatusMark } from "./RunStatusMark"
import type { Run } from "./run"

/** Detail status line: mark + word (the word carries the meaning) and the only
 *  freshness claim the DTO supports, `Updated <relative>`. */
export const RunStatusLine = ({ run, now }: { readonly run: Run; readonly now: Date }) => (
  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <span className="text-heading">
      <RunStatusMark status={run.status} />
    </span>
    <span className="text-meta text-muted-foreground">
      Updated{" "}
      <time dateTime={run.updatedAt.toISOString()} title={run.updatedAt.toISOString()}>
        {formatRelativeTime(run.updatedAt, now)}
      </time>
    </span>
  </p>
)
