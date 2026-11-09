import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { fetchRun, HttpError } from "@/modules/http"
import { isTerminalStatus } from "../lib/run"
import type { Run } from "../lib/run"
import { isStale, retryDelayAt } from "../lib/polling"
import { isVisible, subscribeVisibility } from "./polling-visibility"
import { toRunsError } from "../lib/run-error"
import type { RunsError } from "../lib/run-error"
import { statusLabel } from "../lib/status"
import { toRun } from "../lib/to-run"

/** Detail polling is faster than the list (docs/design/flows.md). */
export const DETAIL_POLL_INTERVAL_MS = 3000
export { RETRY_DELAYS_MS as DETAIL_RETRY_DELAYS_MS } from "../lib/polling"

export type RunDetailState =
  | { readonly kind: "loading" }
  | { readonly kind: "not-found" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly run: Run
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
    }

type Mode = "initial" | "manual" | "poll"

type Controller = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  inFlight: boolean
  retryIndex: number
  hasData: boolean
  id: string
  run: Run | undefined
  lastSuccessAt: number | undefined
  intervalMs: number
  mounted: boolean
}

type Update = {
  readonly setState: Dispatch<SetStateAction<RunDetailState>>
  readonly setIsRefreshing: (value: boolean) => void
  readonly setAnnouncement: (value: string) => void
}

const createController = (intervalMs: number): Controller => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  retryIndex: 0,
  hasData: false,
  id: "",
  run: undefined,
  lastSuccessAt: undefined,
  intervalMs,
  mounted: false,
})

const clearTimer = (controller: Controller): void => {
  if (controller.timer !== undefined) {
    clearTimeout(controller.timer)
    controller.timer = undefined
  }
}

const shouldContinue = (controller: Controller): boolean =>
  controller.mounted &&
  isVisible() &&
  controller.run !== undefined &&
  !isTerminalStatus(controller.run.status)

/** A different id is a different resource: drop timers, snapshot and status so
 *  the previous run never renders under the new URL. */
const resetForNewId = (controller: Controller, update: Update): void => {
  clearTimer(controller)
  controller.abort?.abort()
  controller.run = undefined
  controller.hasData = false
  controller.lastSuccessAt = undefined
  controller.retryIndex = 0
  controller.inFlight = false
  update.setIsRefreshing(false)
  update.setState({ kind: "loading" })
  update.setAnnouncement("")
}

const announcementFor = (previous: Run | undefined, next: Run): string =>
  previous !== undefined && previous.status !== next.status
    ? `Run status changed to ${statusLabel(next.status)}.`
    : ""

const applySuccess = (controller: Controller, update: Update, run: Run): void => {
  const announcement = announcementFor(controller.run, run)

  controller.run = run
  controller.hasData = true
  controller.lastSuccessAt = Date.now()
  controller.retryIndex = 0

  update.setState({
    kind: "ready",
    run,
    lastSuccessAt: new Date(controller.lastSuccessAt),
    sync: "idle",
  })

  if (announcement !== "") {
    update.setAnnouncement(announcement)
  }
}

const scheduleNext = (controller: Controller, update: Update, delayMs: number): void => {
  clearTimer(controller)

  if (!shouldContinue(controller)) {
    return
  }

  controller.timer = setTimeout(() => {
    void requestRun(controller, update, "poll")
  }, delayMs)
}

const applyFailure = (controller: Controller, update: Update, cause: unknown): void => {
  if (cause instanceof HttpError && cause.status === 404) {
    controller.hasData = false
    controller.run = undefined
    update.setState({ kind: "not-found" })

    return
  }

  const current = controller.run

  if (!controller.hasData || current === undefined) {
    update.setState({ kind: "load-error", error: toRunsError(cause) })

    return
  }

  const retryDelay = retryDelayAt(controller.retryIndex)

  controller.retryIndex += 1

  update.setState({
    kind: "ready",
    run: current,
    lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
    sync: "paused",
  })

  scheduleNext(controller, update, retryDelay)
}

const beginRequest = (
  controller: Controller,
  update: Update,
  mode: Mode,
): AbortController | null => {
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

const settle = (controller: Controller, update: Update, request: AbortController): void => {
  if (controller.abort === request) {
    controller.abort = undefined
    controller.inFlight = false
    update.setIsRefreshing(false)
  }
}

const runRequest = async (
  controller: Controller,
  update: Update,
  request: AbortController,
): Promise<void> => {
  try {
    const dto = await fetchRun(controller.id, { signal: request.signal })

    if (controller.mounted && !request.signal.aborted) {
      applySuccess(controller, update, toRun(dto))
      scheduleNext(controller, update, controller.intervalMs)
    }
  } catch (cause: unknown) {
    if (!request.signal.aborted && controller.mounted) {
      applyFailure(controller, update, cause)
    }
  } finally {
    settle(controller, update, request)
  }
}

const requestRun = async (controller: Controller, update: Update, mode: Mode): Promise<void> => {
  const request = beginRequest(controller, update, mode)

  if (request === null) {
    return
  }

  await runRequest(controller, update, request)
}

/**
 * Server state for one run: explicit state at a time, 3 s polling while the
 * status is live and the tab is visible, failure backoff, and a manual refresh
 * that cancels/restarts the timer. `applyRun` accepts an authoritative DTO
 * (cancel response) so the page renders it directly instead of refetching.
 */
export const useRun = (
  id: string,
  options?: { readonly intervalMs?: number | undefined },
): {
  readonly state: RunDetailState
  readonly refresh: () => void
  readonly applyRun: (run: Run) => void
  readonly applyNotFound: () => void
  readonly isRefreshing: boolean
  readonly announcement: string
} => {
  const [state, setState] = useState<RunDetailState>({ kind: "loading" })
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const controllerRef = useRef<Controller | null>(null)

  const getController = useEvent((): Controller => {
    const intervalMs = options?.intervalMs ?? DETAIL_POLL_INTERVAL_MS

    controllerRef.current ??= createController(intervalMs)
    controllerRef.current.intervalMs = intervalMs

    return controllerRef.current
  })

  useEffect(() => {
    const controller = getController()
    const update = { setState, setIsRefreshing, setAnnouncement }

    if (controller.id !== "" && controller.id !== id) {
      resetForNewId(controller, update)
    }

    controller.id = id
    controller.mounted = true
    void requestRun(controller, update, "initial")

    const onVisibilityChange = (): void => {
      if (!controller.mounted) {
        return
      }

      if (!isVisible()) {
        clearTimer(controller)

        return
      }

      if (controller.hasData && isStale(controller.lastSuccessAt, controller.intervalMs)) {
        void requestRun(controller, update, "poll")

        return
      }

      scheduleNext(controller, update, controller.intervalMs)
    }

    const unsubscribe = subscribeVisibility(onVisibilityChange)

    return () => {
      controller.mounted = false
      clearTimer(controller)
      controller.abort?.abort()
      // A torn-down request must not settle: `settle` only acts when the
      // controller still owns the in-flight abort handle.
      controller.abort = undefined
      controller.inFlight = false
      unsubscribe()
    }
  }, [id, getController])

  const refresh = useEvent((): void => {
    void requestRun(getController(), { setState, setIsRefreshing, setAnnouncement }, "manual")
  })

  const applyRun = useEvent((run: Run): void => {
    const controller = getController()

    applySuccess(controller, { setState, setIsRefreshing, setAnnouncement }, run)
    controller.abort?.abort()
    controller.inFlight = false
    scheduleNext(controller, { setState, setIsRefreshing, setAnnouncement }, controller.intervalMs)
  })

  const applyNotFound = useEvent((): void => {
    const controller = getController()

    clearTimer(controller)
    controller.abort?.abort()
    controller.hasData = false
    controller.run = undefined
    controller.inFlight = false
    setState({ kind: "not-found" })
  })

  return { state, refresh, applyRun, applyNotFound, isRefreshing, announcement }
}
