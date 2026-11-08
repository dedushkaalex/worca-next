import { Link } from "react-router-dom"
import { buttonVariants } from "@/common/ui/button-variants"
import { cn } from "@/common/libs/cn"
import { formatRelativeTime } from "@/common/libs/time-format"

export type RunsHeaderProps = {
  readonly count: number
  readonly lastSuccessAt: Date | undefined
}

/** Page head: h1, the count/freshness meta line and the one primary action
 *  (`New run`). Manual refresh lives in the toolbar, not here. */
export const RunsHeader = ({ count, lastSuccessAt }: RunsHeaderProps) => (
  <header className="flex flex-wrap items-start justify-between gap-4">
    <div className="flex flex-col gap-1">
      <h1 className="text-page text-foreground">Runs</h1>
      <p className="text-meta text-muted-foreground">
        {count === 1 ? "1 run" : `${count} runs`}
        {lastSuccessAt === undefined ? null : (
          <span> · Updated {formatRelativeTime(lastSuccessAt)}</span>
        )}
      </p>
    </div>
    <Link to="/runs/new" className={cn(buttonVariants({ variant: "primary" }))}>
      New run
    </Link>
  </header>
)
