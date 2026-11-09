import { Link } from "react-router-dom"
import { formatAbsoluteTime, formatDuration, formatRelativeTime } from "@/common/libs/time-format"
import { TableCell, TableRow } from "@/common/ui/table"
import { isTerminalStatus } from "../lib/run"
import type { Run } from "../lib/run"
import { RunStatusMark } from "./RunStatusMark"

const shortId = (id: string): string => id.slice(0, 8)

const durationLabel = (run: Run): string | undefined =>
  isTerminalStatus(run.status) ? formatDuration(run.startedAt, run.finishedAt) : undefined

const DurationValue = ({ run }: { readonly run: Run }) => {
  const duration = durationLabel(run)

  return duration ?? <span className="text-muted-foreground">—</span>
}

const TimeValue = ({ value }: { readonly value: Date | undefined }) =>
  value === undefined ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <time dateTime={value.toISOString()} title={formatAbsoluteTime(value)}>
      {formatRelativeTime(value)}
    </time>
  )

/** One run row. The whole row opens the detail through one stretched link in
 *  the Run cell; every other cell is text (no nested interactive elements). */
export const RunRow = ({ run, now }: { readonly run: Run; readonly now: Date }) => (
  <TableRow>
    <TableCell label="Status">
      <span className="flex items-center justify-between gap-2">
        <RunStatusMark status={run.status} />
        <span className="runs-updated-stacked">
          <time dateTime={run.updatedAt.toISOString()} title={formatAbsoluteTime(run.updatedAt)}>
            {formatRelativeTime(run.updatedAt, now)}
          </time>
        </span>
      </span>
    </TableCell>
    <TableCell label="Run">
      <span className="flex min-w-0 flex-col">
        <Link
          to={`/runs/${run.id}`}
          aria-label={`Open run: ${run.title.slice(0, 60)}`}
          title={run.title}
          className="runs-row-link runs-run-title text-body-strong text-foreground"
        >
          {run.title}
        </Link>
        <span className="mt-0.5 font-mono text-meta text-muted-foreground">{shortId(run.id)}</span>
        <span className="runs-fold-meta mt-0.5 text-meta text-muted-foreground">
          Started <TimeValue value={run.startedAt} /> · Duration <DurationValue run={run} />
        </span>
      </span>
    </TableCell>
    <TableCell label="Started" className="runs-col-started">
      <TimeValue value={run.startedAt} />
    </TableCell>
    <TableCell label="Duration" numeric className="runs-col-duration">
      <DurationValue run={run} />
    </TableCell>
    <TableCell label="Updated" className="runs-col-updated">
      <time dateTime={run.updatedAt.toISOString()} title={formatAbsoluteTime(run.updatedAt)}>
        {formatRelativeTime(run.updatedAt, now)}
      </time>
    </TableCell>
  </TableRow>
)
