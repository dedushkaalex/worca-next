import type { RefObject } from "react"
import { Link } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { RunDetailHeadActions } from "../presentational/RunDetailHeadActions"
import type { Run } from "../lib/run"
import { runHeadline } from "../lib/run-detail"

export type RunDetailHeaderProps = {
  readonly run: Run | null
  readonly h1: string
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly isRefreshing: boolean
  readonly announcement: string
  readonly notice: string
  readonly onRefresh: () => void
}

/** Breadcrumb + title + head actions + the page's live regions. The h1 is
 *  focusable so a route change lands there (design §Keyboard and focus). */
export const RunDetailHeader = ({
  run,
  h1,
  headingRef,
  isRefreshing,
  announcement,
  notice,
  onRefresh,
}: RunDetailHeaderProps) => (
  <>
    <nav
      aria-label="Breadcrumb"
      className="flex items-center gap-2 text-meta text-muted-foreground"
    >
      <Link
        to={ROUTES.runs}
        className="rounded-xs hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        Runs
      </Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{run === null ? "Run" : run.id.slice(0, 8)}</span>
    </nav>
    <header className="flex flex-wrap items-start justify-between gap-4">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="run-detail-title max-w-prose text-page text-foreground"
        title={run?.title}
      >
        {h1}
      </h1>
      <RunDetailHeadActions onRefresh={onRefresh} isRefreshing={isRefreshing} />
    </header>
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
    {notice === "" ? null : <output className="text-meta text-muted-foreground">{notice}</output>}
    {run === null ? null : (
      <output className="sr-only">{`Run page: ${runHeadline(run.title)}`}</output>
    )}
  </>
)
