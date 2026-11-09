import { RUN_STATUSES, isTerminalStatus } from "./run"
import type { Run, RunStatus } from "./run"

export const RUN_SECTION_CAP = 25

export type RunSortKey = "started" | "updated" | "duration"
/** Internal section default only; not addressable through `?sort=`. */
type SectionSortKey = RunSortKey | "created"
export type SortDirection = "asc" | "desc"

export type RunSort = {
  readonly key: RunSortKey
  readonly direction: SortDirection
}

type SectionSort = {
  readonly key: SectionSortKey
  readonly direction: SortDirection
}

export type RunFilter = {
  /** Stored status name; the UI word (Stopped) is applied by the status map. */
  readonly status: RunStatus | null
  readonly query: string
}

export type RunSectionKey = "needs-you" | "running" | "waiting" | "recent"

type SectionDefinition = {
  readonly key: RunSectionKey
  readonly title: string
  readonly statuses: ReadonlyArray<RunStatus>
  readonly defaultSort: SectionSort
}

/** Fixed section order and default sort (design runs-ui.md §Sections). */
export const RUN_SECTION_DEFINITIONS: ReadonlyArray<SectionDefinition> = [
  {
    key: "needs-you",
    title: "Needs you",
    statuses: ["needs-you"],
    defaultSort: { key: "updated", direction: "asc" },
  },
  {
    key: "running",
    title: "Running",
    statuses: ["starting", "working"],
    defaultSort: { key: "updated", direction: "desc" },
  },
  {
    key: "waiting",
    title: "Waiting",
    statuses: ["waiting"],
    defaultSort: { key: "created", direction: "asc" },
  },
  {
    key: "recent",
    title: "Recent",
    statuses: ["paused", "interrupted", "done", "failed", "cancelled"],
    defaultSort: { key: "updated", direction: "desc" },
  },
]

export type RunSection = {
  readonly key: RunSectionKey
  readonly title: string
  readonly runs: ReadonlyArray<Run>
  readonly total: number
  readonly hiddenCount: number
  readonly expanded: boolean
}

const isSortKey = (value: string): value is RunSortKey =>
  value === "started" || value === "updated" || value === "duration"

const isSortDirection = (value: string): value is SortDirection =>
  value === "asc" || value === "desc"

export const parseRunSort = (value: string | null): RunSort | null => {
  if (value === null) {
    return null
  }

  const [key, direction, ...rest] = value.split("-")

  if (key === undefined || direction === undefined || rest.length > 0) {
    return null
  }

  return isSortKey(key) && isSortDirection(direction) ? { key, direction } : null
}

export const runSortToParam = (sort: RunSort): string => `${sort.key}-${sort.direction}`

const isRunStatus = (value: string): value is RunStatus =>
  RUN_STATUSES.some((status) => status === value)

export const parseRunStatus = (value: string | null): RunStatus | null =>
  value !== null && isRunStatus(value) ? value : null

const normalise = (value: string): string => value.trim().toLocaleLowerCase("en")

export const filterRuns = (runs: ReadonlyArray<Run>, filter: RunFilter): ReadonlyArray<Run> => {
  const query = normalise(filter.query)

  return runs.filter((run) => {
    if (filter.status !== null && run.status !== filter.status) {
      return false
    }

    return query === "" || normalise(run.title).includes(query) || normalise(run.id).includes(query)
  })
}

/** Per-status counts for the filter options, within the current search. */
export type RunStatusCounts = ReadonlyMap<RunStatus, number>

export const countRunsByStatus = (runs: ReadonlyArray<Run>, query: string): RunStatusCounts => {
  const filtered = filterRuns(runs, { status: null, query })
  const counts = new Map<RunStatus, number>(RUN_STATUSES.map((status) => [status, 0]))

  for (const run of filtered) {
    counts.set(run.status, (counts.get(run.status) ?? 0) + 1)
  }

  return counts
}

const sortValue = (run: Run, key: SectionSortKey): number | null => {
  if (key === "created") {
    return run.createdAt.getTime()
  }

  if (key === "updated") {
    return run.updatedAt.getTime()
  }

  if (key === "started") {
    return run.startedAt?.getTime() ?? null
  }

  return run.startedAt === undefined || run.finishedAt === undefined
    ? null
    : run.finishedAt.getTime() - run.startedAt.getTime()
}

/** One comparator, stated once: missing values go last in both directions and
 *  ties break by id ascending in both directions (design §Filter/sort). */
const compareRuns =
  (sort: SectionSort) =>
  (first: Run, second: Run): number => {
    const firstValue = sortValue(first, sort.key)
    const secondValue = sortValue(second, sort.key)

    if (firstValue === null || secondValue === null) {
      if (firstValue === null && secondValue === null) {
        return first.id.localeCompare(second.id)
      }

      return firstValue === null ? 1 : -1
    }

    if (firstValue !== secondValue) {
      return sort.direction === "asc" ? firstValue - secondValue : secondValue - firstValue
    }

    return first.id.localeCompare(second.id)
  }

export const isPollingRun = (run: Run): boolean => !isTerminalStatus(run.status)

export type BuildSectionsInput = {
  readonly runs: ReadonlyArray<Run>
  readonly filter: RunFilter
  readonly sort: RunSort | null
  readonly expandedSections?: ReadonlySet<RunSectionKey>
}

/** Builds the four fixed sections from the filtered runs. A section with no
 *  rows is omitted; each section is capped at 25 rows until expanded. */
export const buildRunSections = ({
  runs,
  filter,
  sort,
  expandedSections,
}: BuildSectionsInput): ReadonlyArray<RunSection> => {
  const filtered = filterRuns(runs, filter)

  const sections: RunSection[] = []

  for (const definition of RUN_SECTION_DEFINITIONS) {
    const sectionRuns = filtered.filter((run) => definition.statuses.includes(run.status))

    if (sectionRuns.length === 0) {
      continue
    }

    const sorted = [...sectionRuns].toSorted(compareRuns(sort ?? definition.defaultSort))
    const expanded = expandedSections?.has(definition.key) ?? false
    const visible = expanded ? sorted : sorted.slice(0, RUN_SECTION_CAP)

    sections.push({
      key: definition.key,
      title: definition.title,
      runs: visible,
      total: sorted.length,
      hiddenCount: sorted.length - visible.length,
      expanded,
    })
  }

  return sections
}

/** The cap row is always literally `Show 25 more`; expanding reveals the
 *  rest of that section in place (design runs-ui.md §Sections). */
export const showMoreLabel = (): string => "Show 25 more"
