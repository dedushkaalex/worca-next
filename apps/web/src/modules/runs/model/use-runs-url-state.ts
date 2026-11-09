import { useDebounceValue } from "@siberiacancode/reactuse"
import { useSearchParams } from "react-router-dom"
import { parseRunSort, parseRunStatus, runSortToParam } from "../lib/run-list"
import type { RunFilter, RunSort } from "../lib/run-list"
import type { RunStatus } from "../lib/run"

export type RunsUrlState = {
  readonly filter: RunFilter
  /** Immediate input value; `filter.query` is the 150 ms debounced one. */
  readonly queryInput: string
  readonly sort: RunSort | null
  readonly setStatus: (status: RunStatus | null) => void
  readonly setQuery: (query: string) => void
  readonly toggleSort: (key: RunSort["key"]) => void
  readonly clear: () => void
}

const SEARCH_DEBOUNCE_MS = 150

/** URL is the source of truth for `?status=&q=&sort=` so back/forward and a
 *  shared link restore the same view; invalid values fall back to defaults. */
export const useRunsUrlState = (): RunsUrlState => {
  const [params, setParams] = useSearchParams()
  const status = parseRunStatus(params.get("status"))
  const sort = parseRunSort(params.get("sort"))
  const queryInput = params.get("q") ?? ""
  const query = useDebounceValue(queryInput, SEARCH_DEBOUNCE_MS)

  const write = (next: URLSearchParams, replace: boolean): void => {
    setParams(next, { replace })
  }

  const setStatus = (nextStatus: RunStatus | null): void => {
    const next = new URLSearchParams(params)

    if (nextStatus === null) {
      next.delete("status")
    } else {
      next.set("status", nextStatus)
    }

    write(next, false)
  }

  const setQuery = (nextQuery: string): void => {
    const next = new URLSearchParams(params)

    if (nextQuery.trim() === "") {
      next.delete("q")
    } else {
      next.set("q", nextQuery)
    }

    write(next, true)
  }

  const toggleSort = (key: RunSort["key"]): void => {
    const next = new URLSearchParams(params)
    const direction = sort?.key === key && sort.direction === "desc" ? "asc" : "desc"

    next.set("sort", runSortToParam({ key, direction }))
    write(next, false)
  }

  const clear = (): void => {
    const next = new URLSearchParams(params)

    next.delete("status")
    next.delete("q")
    next.delete("sort")
    write(next, true)
  }

  return { filter: { status, query }, queryInput, sort, setStatus, setQuery, toggleSort, clear }
}
