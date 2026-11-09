import { formatRelativeTime } from "@/common/libs/time-format"
import { NewRunLink } from "./NewRunLink"

export type RunsHeaderProps = {
  readonly count: number | undefined
  readonly lastSuccessAt: Date | undefined
}

/** Page head: h1, the count/freshness meta line and the one primary action
 *  (`New run`). Manual refresh lives in the toolbar, not here. */
export const RunsHeader = ({ count, lastSuccessAt }: RunsHeaderProps) => (
  <header className="flex flex-wrap items-start justify-between gap-4">
    <div className="flex flex-col gap-1">
      <h1 className="text-page text-foreground">Runs</h1>
      {count === undefined && lastSuccessAt === undefined ? null : (
        <p className="text-meta text-muted-foreground">
          {count === undefined ? null : count === 1 ? "1 run" : `${count} runs`}
          {lastSuccessAt === undefined ? null : (
            <span> · Updated {formatRelativeTime(lastSuccessAt)}</span>
          )}
        </p>
      )}
    </div>
    <NewRunLink />
  </header>
)
