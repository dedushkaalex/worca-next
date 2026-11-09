import { Button } from "@/common/ui/button"
import { Spinner } from "@/common/ui/spinner"
import { Input } from "@/common/ui/input"
import { RUN_STATUSES } from "../lib/run"
import type { RunStatus } from "../lib/run"
import { parseRunStatus } from "../lib/run-list"
import type { RunStatusCounts } from "../lib/run-list"
import { statusLabel } from "../lib/status"

export type RunsToolbarProps = {
  readonly status: RunStatus | null
  readonly query: string
  readonly counts: RunStatusCounts | undefined
  readonly hasActiveFilters: boolean
  readonly onStatusChange: (status: RunStatus | null) => void
  readonly onQueryChange: (query: string) => void
  readonly onClear: () => void
  readonly isRefreshing: boolean
  readonly onRefresh: () => void
}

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

/** Filter sentence + search field. Only narrows the loaded array; nothing here
 *  issues a request or pretends server-side filtering exists (G1). */
export const RunsToolbar = ({
  status,
  query,
  counts,
  hasActiveFilters,
  onStatusChange,
  onQueryChange,
  onClear,
  isRefreshing,
  onRefresh,
}: RunsToolbarProps) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-2">
      <label htmlFor="runs-status-filter" className="text-label text-foreground">
        Showing
      </label>
      <select
        id="runs-status-filter"
        aria-label="Filter runs by status"
        value={status ?? ""}
        onChange={(event) => {
          onStatusChange(parseRunStatus(event.target.value))
        }}
        className="control h-8 rounded-sm border border-input bg-background px-2.5 text-label text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
      >
        <option value="">All statuses</option>
        {RUN_STATUSES.map((runStatus) => {
          const count = counts?.get(runStatus) ?? 0

          return (
            <option key={runStatus} value={runStatus}>
              {counts === undefined
                ? statusLabel(runStatus)
                : `${statusLabel(runStatus)} (${count})`}
            </option>
          )
        })}
      </select>
      {hasActiveFilters ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onClear()
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
    <div className="flex items-center gap-2">
      <div className="w-full sm:w-64">
        <Input
          type="search"
          aria-label="Search runs by prompt"
          placeholder="Search runs"
          value={query}
          onChange={(event) => {
            onQueryChange(event.target.value)
          }}
        />
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Refresh runs"
        title="Refresh runs"
        onClick={() => {
          onRefresh()
        }}
      >
        {isRefreshing ? <Spinner size="sm" decorative /> : <RefreshIcon />}
      </Button>
    </div>
  </div>
)
