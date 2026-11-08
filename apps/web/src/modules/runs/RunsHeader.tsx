import { Link } from "react-router-dom"
import { Button } from "@/common/ui/button"
import { buttonVariants } from "@/common/ui/button-variants"
import { cn } from "@/common/libs/cn"
import { formatRelativeTime } from "@/common/libs/time-format"

const RefreshIcon = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    className="size-4"
  >
    <path d="M13 8a5 5 0 1 1-1.5-3.6" strokeLinecap="round" />
    <path d="M13 2.5V5h-2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export type RunsHeaderProps = {
  readonly count: number
  readonly lastSuccessAt: Date | undefined
  readonly isRefreshing: boolean
  readonly onRefresh: () => void
}

/** Page head: h1, the count/freshness meta line, one primary (`New run`) and
 *  the always-present manual refresh. */
export const RunsHeader = ({ count, lastSuccessAt, isRefreshing, onRefresh }: RunsHeaderProps) => (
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
    <div className="flex items-center gap-2">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Refresh runs"
        title="Refresh runs"
        loading={isRefreshing}
        onClick={onRefresh}
      >
        {isRefreshing ? null : <RefreshIcon />}
      </Button>
      <Link to="/runs/new" className={cn(buttonVariants({ variant: "primary" }))}>
        New run
      </Link>
    </div>
  </header>
)
