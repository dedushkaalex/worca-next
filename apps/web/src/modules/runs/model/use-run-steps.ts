import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { fetchRunSteps } from "@/modules/http"
import { retryDelayAt } from "../lib/polling"
import type { RunsError } from "../lib/run-error"
import { toRunsError } from "../lib/run-error"
import type { Step } from "../lib/step"
import { stepChangesAnnouncement } from "../lib/step-announcement"
import { toStep } from "../lib/to-step"
import { isVisible, subscribeVisibility } from "./polling-visibility"

export const STEPS_POLL_INTERVAL_MS = 3000

export type RunStepsState =
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly steps: ReadonlyArray<Step>
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
    }

type Controller = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  inFlight: boolean
  mounted: boolean
  hasData: boolean
  steps: ReadonlyArray<Step>
  lastSuccessAt: number | undefined
  retryIndex: number
  intervalMs: number
  active: boolean
  runId: string
}

type Update = {
  readonly setState: Dispatch<SetStateAction<RunStepsState>>
  readonly setAnnouncement: (value: string) => void
}

const createController = (): Controller => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  mounted: false,
  hasData: false,
  steps: [],
  lastSuccessAt: undefined,
  retryIndex: 0,
  intervalMs: STEPS_POLL_INTERVAL_MS,
  active: false,
  runId: "",
})

const clearTimer = (controller: Controller): void => {
  if (controller.timer !== undefined) {
    clearTimeout(controller.timer)
    controller.timer = undefined
  }
}

const scheduleNext = (controller: Controller, update: Update, delayMs: number): void => {
  clearTimer(controller)

  if (!controller.mounted || !controller.active || !isVisible()) {
    return
  }

  controller.timer = setTimeout(() => {
    void loadSteps(controller, update, "poll")
  }, delayMs)
}

const applySuccess = (controller: Controller, update: Update, steps: ReadonlyArray<Step>): void => {
  // No announcement on the first snapshot: only later state changes are news.
  const announcement = controller.hasData ? stepChangesAnnouncement(controller.steps, steps) : ""

  controller.steps = steps
  controller.hasData = true
  controller.lastSuccessAt = Date.now()
  controller.retryIndex = 0

  update.setState({
    kind: "ready",
    steps,
    lastSuccessAt: new Date(controller.lastSuccessAt),
    sync: "idle",
  })

  if (announcement !== "") {
    update.setAnnouncement(announcement)
  }
}

const applyFailure = (controller: Controller, update: Update, cause: unknown): void => {
  if (!controller.hasData) {
    update.setState({ kind: "load-error", error: toRunsError(cause) })

    return
  }

  update.setState({
    kind: "ready",
    steps: controller.steps,
    lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
    sync: "paused",
  })
}

const begin = (
  controller: Controller,
  update: Update,
  mode: "initial" | "poll" | "manual",
): AbortController | null => {
  if (controller.inFlight && mode === "poll") {
    return null
  }

  controller.abort?.abort()
  clearTimer(controller)

  const request = new AbortController()

  controller.abort = request
  controller.inFlight = true

  return request
}

const settle = (controller: Controller, request: AbortController): void => {
  if (controller.abort === request) {
    controller.abort = undefined
    controller.inFlight = false
  }
}

const loadSteps = async (
  controller: Controller,
  update: Update,
  mode: "initial" | "poll" | "manual",
): Promise<void> => {
  const request = begin(controller, update, mode)

  if (request === null) {
    return
  }

  try {
    const dtos = await fetchRunSteps(controller.runId, { signal: request.signal })

    if (controller.mounted && !request.signal.aborted) {
      applySuccess(
        controller,
        update,
        dtos.map((dto) => toStep(dto)),
      )

      scheduleNext(controller, update, controller.intervalMs)
    }
  } catch (cause) {
    if (!request.signal.aborted && controller.mounted) {
      applyFailure(controller, update, cause)
      controller.retryIndex += 1
      scheduleNext(controller, update, retryDelayAt(controller.retryIndex - 1))
    }
  } finally {
    settle(controller, request)
  }
}

/** Steps for one run: 3 s polling while the run is live and the tab visible,
 *  pause on hidden tab + one stale refetch on return, last snapshot kept on a
 *  failed poll. */
export const useRunSteps = (
  runId: string,
  options?: { readonly intervalMs?: number | undefined; readonly active?: boolean },
): {
  readonly state: RunStepsState
  readonly refresh: () => void
  readonly announcement: string
} => {
  const [state, setState] = useState<RunStepsState>({ kind: "loading" })
  const [announcement, setAnnouncement] = useState("")
  const controllerRef = useRef<Controller | null>(null)

  const getController = useEvent((): Controller => {
    controllerRef.current ??= createController()

    return controllerRef.current
  })

  useEffect(() => {
    const controller = getController()
    const update = { setState, setAnnouncement }

    controller.mounted = true
    controller.runId = runId
    controller.active = options?.active ?? true
    controller.intervalMs = options?.intervalMs ?? STEPS_POLL_INTERVAL_MS
    void loadSteps(controller, update, "initial")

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
        Date.now() - controller.lastSuccessAt >= controller.intervalMs

      if (controller.hasData && stale) {
        void loadSteps(controller, update, "poll")

        return
      }

      scheduleNext(controller, update, controller.intervalMs)
    }

    const unsubscribe = subscribeVisibility(onVisibilityChange)

    return () => {
      controller.mounted = false
      clearTimer(controller)
      controller.abort?.abort()
      controller.abort = undefined
      controller.inFlight = false
      unsubscribe()
    }
  }, [getController, options?.active, options?.intervalMs, runId])

  const refresh = useEvent((): void => {
    void loadSteps(getController(), { setState, setAnnouncement }, "manual")
  })

  return { state, refresh, announcement }
}
