import type { ReactNode } from "react"
import { formatAbsoluteTime } from "@/common/libs/time-format"
import { CopyRunId } from "./CopyRunId"
import { runDurationLabel } from "../lib/run-detail"
import type { Run } from "../lib/run"
import { statusLabel } from "../lib/status"

type Fact = {
  readonly label: string
  readonly value: ReactNode
}

const FactRow = ({ label, value }: Fact) => (
  <div className="run-fact grid grid-cols-[7.5rem_1fr] items-baseline gap-2 py-1">
    <dt className="text-caption text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-body">{value}</dd>
  </div>
)

/** Facts `<dl>`: Status, Created, Started, Finished, Duration and the full,
 *  copyable run id. Absent bookends are omitted (product S2-1); Duration
 *  follows product S2-2. */
export const RunFacts = ({ run, now }: { readonly run: Run; readonly now: Date }) => {
  const duration = runDurationLabel(run, now)

  const facts: ReadonlyArray<Fact> = [
    { label: "Status", value: statusLabel(run.status) },
    {
      label: "Created",
      value: (
        <time dateTime={run.createdAt.toISOString()}>{formatAbsoluteTime(run.createdAt)}</time>
      ),
    },
    ...(run.startedAt === undefined
      ? []
      : [
          {
            label: "Started",
            value: (
              <time dateTime={run.startedAt.toISOString()}>
                {formatAbsoluteTime(run.startedAt)}
              </time>
            ),
          },
        ]),
    ...(run.finishedAt === undefined
      ? []
      : [
          {
            label: "Finished",
            value: (
              <time dateTime={run.finishedAt.toISOString()}>
                {formatAbsoluteTime(run.finishedAt)}
              </time>
            ),
          },
        ]),
    ...(duration === undefined ? [] : [{ label: "Duration", value: duration }]),
    {
      label: "Run ID",
      value: (
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all font-mono text-caption">{run.id}</span>
          <CopyRunId value={run.id} />
        </span>
      ),
    },
  ]

  return (
    <dl className="run-facts divide-y divide-border rounded-md border border-border px-4 py-2">
      {facts.map((fact) => (
        <FactRow key={fact.label} label={fact.label} value={fact.value} />
      ))}
    </dl>
  )
}
