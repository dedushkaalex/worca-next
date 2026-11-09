import { useEffect, useState, type ReactNode } from "react"
import { Button } from "@/common/ui/button"
import { EmptyState } from "@/common/ui/empty-state"
import { ErrorState } from "@/common/ui/error-state"
import { RunsSection } from "../presentational/RunsSection"
import type { RunFilter, RunSectionKey, RunSort } from "../lib/run-list"
import { buildRunSections } from "../lib/run-list"
import type { RunsState } from "../model/use-runs"

const LOADING_TEXT_DELAY_MS = 300

/** The quiet loading line appears only after 300 ms; the list region owns
 *  `aria-busy`, no spinner or skeleton. */
const LoadingLine = () => {
  const [showText, setShowText] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      setShowText(true)
    }, LOADING_TEXT_DELAY_MS)

    return () => {
      clearTimeout(timer)
    }
  }, [])

  return <p className="py-16 text-meta text-muted-foreground">{showText ? "Loading runs…" : ""}</p>
}

type EmptyRunsProps = {
  readonly hasActiveFilters: boolean
  readonly onClear: () => void
  readonly onRefresh: () => void
  readonly newRunAction: ReactNode
}

const EmptyRuns = ({ hasActiveFilters, onClear, onRefresh, newRunAction }: EmptyRunsProps) =>
  hasActiveFilters ? (
    <EmptyState
      title="No runs match these filters."
      secondaryAction={
        <Button variant="ghost" onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  ) : (
    <EmptyState
      title="No runs yet."
      description="Start a run and its progress will appear here."
      action={newRunAction}
      secondaryAction={
        <Button variant="ghost" onClick={onRefresh}>
          Refresh
        </Button>
      }
    />
  )

export type RunsListStateProps = {
  readonly state: RunsState
  readonly filter: RunFilter
  readonly sort: RunSort | null
  readonly expanded: ReadonlySet<RunSectionKey>
  readonly now: Date
  readonly newRunAction: ReactNode
  readonly onSort: (key: NonNullable<RunSort>["key"]) => void
  readonly onExpand: (key: RunSectionKey) => void
  readonly onClear: () => void
  readonly onRefresh: () => void
}

/** Loading / load-error / empty / filtered-empty / sections, in one region so
 *  `aria-busy` and the height stay stable across states. */
export const RunsListState = ({
  state,
  filter,
  sort,
  expanded,
  now,
  newRunAction,
  onSort,
  onExpand,
  onClear,
  onRefresh,
}: RunsListStateProps) => {
  const ready = state.kind === "ready" ? state : null

  const sections = buildRunSections({
    runs: ready?.runs ?? [],
    filter,
    sort,
    expandedSections: expanded,
  })

  const hasActiveFilters = filter.status !== null || filter.query !== ""

  return (
    <div aria-busy={state.kind === "loading"} className="min-h-64">
      {state.kind === "loading" ? <LoadingLine /> : null}
      {state.kind === "load-error" ? (
        <ErrorState
          title="Could not load runs."
          description={state.error.message}
          note="Nothing changed."
          code={state.error.code}
          details={state.error.detail}
          onRetry={onRefresh}
          focusOnMount
        />
      ) : null}
      {ready !== null && sections.length === 0 ? (
        <EmptyRuns
          hasActiveFilters={hasActiveFilters}
          onClear={onClear}
          onRefresh={onRefresh}
          newRunAction={newRunAction}
        />
      ) : null}
      {sections.length > 0 ? (
        <div className="flex flex-col gap-8">
          {sections.map((section) => (
            <RunsSection
              key={section.key}
              section={section}
              sort={sort}
              now={now}
              onSort={onSort}
              onExpand={onExpand}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
