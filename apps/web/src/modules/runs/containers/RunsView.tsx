import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useState } from "react"
import { Button } from "@/common/ui/button"
import { NewRunLink } from "../presentational/NewRunLink"
import { RunsHeader } from "../presentational/RunsHeader"
import { RunsListState } from "./RunsListState"
import { RunsToolbar } from "../presentational/RunsToolbar"
import type { Run } from "../lib/run"
import { countRunsByStatus, filterRuns, isPollingRun } from "../lib/run-list"
import type { RunFilter, RunSectionKey } from "../lib/run-list"
import type { RunsState } from "../model/use-runs"
import { useRuns } from "../model/use-runs"
import { getWebEnv } from "@/common/config/env"
import { useRunsUrlState } from "../model/use-runs-url-state"

/** Stable reference for the relative-time render before the first snapshot. */
const EPOCH = new Date(0)

const listMeta = (state: RunsState, filter: RunFilter) => {
  const ready = state.kind === "ready" ? state : null
  const runs = ready?.runs ?? []

  return {
    ready,
    visibleCount: filterRuns(runs, filter).length,
    counts: countRunsByStatus(runs, filter.query),
    now: ready?.lastSuccessAt ?? EPOCH,
  }
}

/** The whole `/runs` surface: URL-driven filter/search/sort, the four urgency
 *  sections, explicit loading/empty/error/partial states, freshness and
 *  polling. Data comes only from the runs hook (mock or real API). */
export const RunsView = () => {
  const url = useRunsUrlState()
  const { filter, sort } = url
  const [expanded, setExpanded] = useState<ReadonlySet<RunSectionKey>>(new Set())

  const shouldPoll = useEvent((runs: ReadonlyArray<Run>) =>
    filterRuns(runs, filter).some((run) => isPollingRun(run)),
  )

  const { state, refresh, ensurePolling, isRefreshing, announcement } = useRuns({
    shouldPoll,
    ...(getWebEnv().runsPollIntervalMs === undefined
      ? {}
      : { intervalMs: getWebEnv().runsPollIntervalMs }),
  })

  const { ready, visibleCount, counts, now } = listMeta(state, filter)

  useEffect(() => {
    ensurePolling()
  }, [filter.status, filter.query, sort, ensurePolling])

  const expand = (key: RunSectionKey): void => {
    setExpanded((current) => new Set(current).add(key))
  }

  return (
    <div className="flex flex-col gap-8">
      <RunsHeader
        count={ready === null ? undefined : visibleCount}
        lastSuccessAt={ready?.lastSuccessAt}
      />
      <div className="flex flex-col gap-4">
        <RunsToolbar
          status={filter.status}
          query={url.queryInput}
          counts={ready === null ? undefined : counts}
          hasActiveFilters={filter.status !== null || filter.query !== ""}
          onStatusChange={(status) => {
            url.setStatus(status)
          }}
          onQueryChange={(query) => {
            url.setQuery(query)
          }}
          onClear={() => {
            url.clear()
          }}
          isRefreshing={isRefreshing}
          onRefresh={refresh}
        />
        <div className="min-h-6">
          {ready?.sync === "paused" ? (
            <output className="flex items-center gap-3 text-meta text-muted-foreground">
              <span>Updates paused — retrying…</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  refresh()
                }}
              >
                Retry now
              </Button>
            </output>
          ) : null}
        </div>
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <RunsListState
          state={state}
          filter={filter}
          sort={sort}
          expanded={expanded}
          now={now}
          newRunAction={<NewRunLink />}
          onSort={url.toggleSort}
          onExpand={expand}
          onClear={url.clear}
          onRefresh={refresh}
        />
      </div>
    </div>
  )
}
