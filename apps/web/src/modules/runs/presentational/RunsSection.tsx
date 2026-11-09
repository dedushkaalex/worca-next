import { Button } from "@/common/ui/button"
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/common/ui/table"
import { RunRow } from "./RunRow"
import { showMoreLabel } from "../lib/run-list"
import type { RunSection as RunSectionData, RunSort, RunSortKey } from "../lib/run-list"

const SORT_LABEL: Readonly<Record<RunSortKey, string>> = {
  started: "Started",
  duration: "Duration",
  updated: "Updated",
}

const DIRECTION_LABEL: Readonly<Record<RunSortKey, readonly [string, string]>> = {
  started: ["oldest first", "newest first"],
  duration: ["shortest first", "longest first"],
  updated: ["oldest first", "newest first"],
}

const sortDirection = (
  sort: RunSort | null,
  key: RunSortKey,
): "ascending" | "descending" | "none" => {
  if (sort?.key !== key) {
    return "none"
  }

  return sort.direction === "asc" ? "ascending" : "descending"
}

type SortableHeadProps = {
  readonly sortKey: RunSortKey
  readonly sort: RunSort | null
  readonly onSort: (key: RunSortKey) => void
  readonly className?: string
}

const SortableHead = ({ sortKey, sort, onSort, className }: SortableHeadProps) => {
  const direction = sortDirection(sort, sortKey)
  const nextDirection = sort?.key === sortKey && sort.direction === "desc" ? "asc" : "desc"

  return (
    <TableHead
      className={className}
      sort={direction}
      onSort={() => {
        onSort(sortKey)
      }}
      sortLabel={`Sort by ${SORT_LABEL[sortKey]}, ${DIRECTION_LABEL[sortKey][nextDirection === "asc" ? 0 : 1]}`}
    >
      {SORT_LABEL[sortKey]}
    </TableHead>
  )
}

type RunsSectionProps = {
  readonly section: RunSectionData
  readonly sort: RunSort | null
  readonly now: Date
  readonly onSort: (key: RunSortKey) => void
  readonly onExpand: (key: RunSectionData["key"]) => void
}

/** One urgency section: h2 head, its own table with a screen-reader caption,
 *  and the in-place "Show N more" row when the 25-row cap hides rows. */
export const RunsSection = ({ section, sort, now, onSort, onExpand }: RunsSectionProps) => {
  const headingId = `runs-section-${section.key}`

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="text-heading text-foreground">
        {section.title}{" "}
        <span className="text-meta font-normal text-muted-foreground">· {section.total}</span>
      </h2>
      <Table className="runs-table">
        <TableCaption>{`Runs: ${section.title}`}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Status</TableHead>
            <TableHead>Run</TableHead>
            <SortableHead
              sortKey="started"
              sort={sort}
              onSort={onSort}
              className="runs-col-started"
            />
            <SortableHead
              sortKey="duration"
              sort={sort}
              onSort={onSort}
              className="runs-col-duration"
            />
            <SortableHead
              sortKey="updated"
              sort={sort}
              onSort={onSort}
              className="runs-col-updated"
            />
          </TableRow>
        </TableHeader>
        <TableBody>
          {section.runs.map((run) => (
            <RunRow key={run.id} run={run} now={now} />
          ))}
          {section.hiddenCount > 0 ? (
            <TableRow>
              <TableCell colSpan={5}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onExpand(section.key)
                  }}
                >
                  {showMoreLabel()}
                </Button>
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </section>
  )
}
