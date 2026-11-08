import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { Schema } from "effect"
import { fetchRuns, HttpError } from "@/modules/http"
import type { Run, RunStatus } from "./run"
import { isPollingRun } from "./run-list"
import { statusLabel } from "./status"
import { toRun } from "./to-run"

export const LIST_POLL_INTERVAL_MS = 5000
export const RETRY_DELAYS_MS = [3000, 6000, 12000, 30000] as const

export type RunsError = {
  readonly status: number
  readonly message: string
  readonly code?: string
  readonly detail?: string
}

export type RunsState =
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly runs: ReadonlyArray<Run>
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
    }

type RequestMode = "initial" | "manual" | "poll"

type PollController = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  inFlight: boolean
  retryIndex: number
  hasData: boolean
  runs: ReadonlyArray<Run>
  lastSuccessAt: number | undefined
  statusByRun: Map<string, RunStatus>
  shouldPoll: (runs: ReadonlyArray<Run>) => boolean
  intervalMs: number
  mounted: boolean
}

type RunsUpdate = {
  readonly setState: Dispatch<SetStateAction<RunsState>>
  readonly setIsRefreshing: (value: boolean) => void
  readonly setAnnouncement: (value: string) => void
}

const createController = (): PollController => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  retryIndex: 0,
  hasData: false,
  runs: [],
  lastSuccessAt: undefined,
  statusByRun: new Map(),
  shouldPoll: (runs) => runs.some((run) => isPollingRun(run)),
  intervalMs: LIST_POLL_INTERVAL_MS,
  mounted: false,
})

const toRunsError = (cause: unknown): RunsError => {
  if (cause instanceof Schema.SchemaError) {
    return { status: 0, message: "The server returned an unexpected response.", code: "DECODE" }
  }

  if (cause instanceof HttpError) {
    return {
      status: cause.status,
      message: cause.message,
      ...(cause.code === undefined ? {} : { code: cause.code }),
      ...(cause.detail === undefined ? {} : { detail: cause.detail }),
    }
  }

  return { status: 0, message: "The server could not be reached" }
}

const clearTimer = (controller: PollController): void => {
  if (controller.timer !== undefined) {
    clearTimeout(controller.timer)
    controller.timer = undefined
  }
}

const isVisible = (): boolean => document.visibilityState !== "hidden"

const shouldContinue = (controller: PollController): boolean =>
  controller.mounted && isVisible() && controller.shouldPoll(controller.runs)

const announcementFor = (
  controller: PollController,
  runs: ReadonlyArray<Run>,
  mode: RequestMode,
): string => {
  const changes: string[] = []

  for (const run of runs) {
    const previous = controller.statusByRun.get(run.id)

    if (previous !== undefined && previous !== run.status) {
      changes.push(`Run status changed to ${statusLabel(run.status)}.`)
    }
  }

  if (changes.length > 0) {
    return changes.join(" ")
  }

  return mode === "manual" ? "Runs updated." : ""
}

const applySuccess = (
  controller: PollController,
  update: RunsUpdate,
  result: { readonly runs: ReadonlyArray<Run>; readonly mode: RequestMode },
): void => {
  const announcement = announcementFor(controller, result.runs, result.mode)

  controller.runs = result.runs
  controller.hasData = true
  controller.lastSuccessAt = Date.now()
  controller.retryIndex = 0
  controller.statusByRun = new Map(result.runs.map((run) => [run.id, run.status]))

  update.setState({
    kind: "ready",
    runs: result.runs,
    lastSuccessAt: new Date(controller.lastSuccessAt),
    sync: "idle",
  })

  if (announcement !== "") {
    update.setAnnouncement(announcement)
  }
}

const scheduleNext = (controller: PollController, update: RunsUpdate, delayMs: number): void => {
  clearTimer(controller)

  if (!shouldContinue(controller)) {
    return
  }

  controller.timer = setTimeout(() => {
    void requestRuns(controller, update, "poll")
  }, delayMs)
}

const applyFailure = (controller: PollController, update: RunsUpdate, cause: unknown): void => {
  if (!controller.hasData) {
    update.setState({ kind: "load-error", error: toRunsError(cause) })

    return
  }

  const retryDelay =
    RETRY_DELAYS_MS[Math.min(controller.retryIndex, RETRY_DELAYS_MS.length - 1)] ?? 30_000

  controller.retryIndex += 1

  update.setState({
    kind: "ready",
    runs: controller.runs,
    lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
    sync: "paused",
  })

  scheduleNext(controller, update, retryDelay)
}

const beginRequest = (
  controller: PollController,
  update: RunsUpdate,
  mode: RequestMode,
): AbortController | null => {
  // A poll never overlaps another request; an explicit load (initial mount,
  // manual refresh) supersedes the in-flight one instead of being dropped.
  if (controller.inFlight && mode === "poll") {
    return null
  }

  controller.abort?.abort()

  clearTimer(controller)

  const request = new AbortController()

  controller.abort = request
  controller.inFlight = true

  if (mode === "manual") {
    update.setIsRefreshing(true)
  }

  return request
}

const settle = (controller: PollController, update: RunsUpdate, request: AbortController): void => {
  if (controller.abort === request) {
    controller.abort = undefined
    controller.inFlight = false
    update.setIsRefreshing(false)
  }
}

type Attempt = {
  readonly request: AbortController
  readonly mode: RequestMode
}

const runRequest = async (
  controller: PollController,
  update: RunsUpdate,
  attempt: Attempt,
): Promise<void> => {
  try {
    const dtos = await fetchRuns({ signal: attempt.request.signal })

    if (controller.mounted && !attempt.request.signal.aborted) {
      applySuccess(controller, update, { runs: dtos.map((dto) => toRun(dto)), mode: attempt.mode })
      scheduleNext(controller, update, controller.intervalMs)
    }
  } catch (cause: unknown) {
    if (!attempt.request.signal.aborted && controller.mounted) {
      applyFailure(controller, update, cause)
    }
  } finally {
    settle(controller, update, attempt.request)
  }
}

const requestRuns = async (
  controller: PollController,
  update: RunsUpdate,
  mode: RequestMode,
): Promise<void> => {
  const request = beginRequest(controller, update, mode)

  if (request === null) {
    return
  }

  await runRequest(controller, update, { request, mode })
}

/**
 * Server state for the runs list: one explicit state at a time, polling only
 * while the page is visible and a visible run is non-terminal, with the
 * documented 5 s interval and 3→6→12→30 s failure backoff. A failed poll keeps
 * the last good snapshot (`sync: "paused"`) instead of replacing it.
 */
export const useRuns = (options?: {
  readonly shouldPoll?: (runs: ReadonlyArray<Run>) => boolean
  readonly intervalMs?: number | undefined
}): {
  readonly state: RunsState
  readonly refresh: () => void
  readonly ensurePolling: () => void
  readonly isRefreshing: boolean
  readonly announcement: string
} => {
  const [state, setState] = useState<RunsState>({ kind: "loading" })
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const controllerRef = useRef<PollController | null>(null)

  const getController = (): PollController => {
    controllerRef.current ??= createController()

    return controllerRef.current
  }

  useEffect(() => {
    const controller = getController()

    controller.shouldPoll = options?.shouldPoll ?? ((runs) => runs.some((run) => isPollingRun(run)))
    controller.intervalMs = options?.intervalMs ?? LIST_POLL_INTERVAL_MS
  }, [options?.shouldPoll, options?.intervalMs])

  useEffect(() => {
    const controller = getController()
    const update = { setState, setIsRefreshing, setAnnouncement }

    controller.mounted = true
    void requestRuns(controller, update, "initial")

    const onVisibilityChange = (): void => {
      if (!controller.mounted) {
        return
      }

      if (!isVisible()) {
        clearTimer(controller)

        return
      }

      const stale =
        controller.lastSuccessAt !== undefined &&
        Date.now() - controller.lastSuccessAt >= LIST_POLL_INTERVAL_MS

      if (controller.hasData && stale) {
        void requestRuns(controller, update, "poll")

        return
      }

      scheduleNext(controller, update, controller.intervalMs)
    }

    document.addEventListener("visibilitychange", onVisibilityChange)

    return () => {
      controller.mounted = false
      clearTimer(controller)
      controller.abort?.abort()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [])

  const refresh = useEvent((): void => {
    void requestRuns(getController(), { setState, setIsRefreshing, setAnnouncement }, "manual")
  })

  /** Re-arms the timer after a filter change makes a live row visible again. */
  const ensurePolling = useEvent((): void => {
    const controller = getController()

    if (controller.inFlight || controller.timer !== undefined || !shouldContinue(controller)) {
      return
    }

    scheduleNext(controller, { setState, setIsRefreshing, setAnnouncement }, LIST_POLL_INTERVAL_MS)
  })

  return { state, refresh, ensurePolling, isRefreshing, announcement }
}
