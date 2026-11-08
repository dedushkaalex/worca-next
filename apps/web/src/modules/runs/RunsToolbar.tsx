import { Button } from "@/common/ui/button"
import { Input } from "@/common/ui/input"
import { RUN_STATUSES } from "./run"
import type { RunStatus } from "./run"
import { parseRunStatus } from "./run-list"
import type { RunStatusCounts } from "./run-list"
import { statusLabel } from "./status"

export type RunsToolbarProps = {
  readonly status: RunStatus | null
  readonly query: string
  readonly counts: RunStatusCounts
  readonly hasActiveFilters: boolean
  readonly onStatusChange: (status: RunStatus | null) => void
  readonly onQueryChange: (query: string) => void
  readonly onClear: () => void
}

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
        className="h-8 rounded-sm border border-input bg-background px-2.5 text-label text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
      >
        <option value="">All statuses</option>
        {RUN_STATUSES.map((runStatus) => (
          <option key={runStatus} value={runStatus}>
            {statusLabel(runStatus)} ({counts.get(runStatus) ?? 0})
          </option>
        ))}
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
  </div>
)
