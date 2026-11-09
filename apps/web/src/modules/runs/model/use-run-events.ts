import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { fetchRunEvents } from "@/modules/http"
import type { RunsError } from "../lib/run-error"
import { toRunsError } from "../lib/run-error"
import type { RunEvent } from "../lib/run-event"
import { toRunEvent } from "../lib/run-event"
import { isVisible, subscribeVisibility } from "./polling-visibility"

export const EVENTS_POLL_INTERVAL_MS = 3000
export const EVENTS_RENDER_CAP = 200

export type RunEventsState =
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly events: ReadonlyArray<RunEvent>
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
      readonly hasOlder: boolean
    }

type Controller = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setInterval> | undefined
  inFlight: boolean
  mounted: boolean
  events: RunEvent[]
  lastSequence: number | undefined
}

const createController = (): Controller => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  mounted: false,
  events: [],
  lastSequence: undefined,
})

const appendEvents = (controller: Controller, incoming: ReadonlyArray<RunEvent>): void => {
  const known = new Set(controller.events.map((event) => event.id))

  for (const event of incoming) {
    if (!known.has(event.id)) {
      controller.events.push(event)
    }
  }

  controller.events.sort((left, right) => left.sequence - right.sequence)
  controller.events = controller.events.slice(-EVENTS_RENDER_CAP)
  controller.lastSequence = controller.events.at(-1)?.sequence
}

const readyState = (controller: Controller): RunEventsState => ({
  kind: "ready",
  events: controller.events,
  lastSuccessAt: new Date(),
  sync: "idle",
  hasOlder: controller.events.length >= EVENTS_RENDER_CAP,
})

const failureState = (controller: Controller, cause: unknown): RunEventsState =>
  controller.events.length === 0
    ? { kind: "load-error", error: toRunsError(cause) }
    : {
        kind: "ready",
        events: controller.events,
        lastSuccessAt: new Date(),
        sync: "paused",
        hasOlder: controller.events.length >= EVENTS_RENDER_CAP,
      }

/** Persistent event log: cursor append (`after=last sequence`), 3 s polling,
 *  newest 200 events rendered. */
export const useRunEvents = (
  runId: string,
  options?: { readonly intervalMs?: number | undefined; readonly active?: boolean },
): { readonly state: RunEventsState; readonly refresh: () => void } => {
  const [state, setState] = useState<RunEventsState>({ kind: "loading" })
  const controllerRef = useRef<Controller | null>(null)

  const load = useEvent(async (controller: Controller, initial: boolean): Promise<void> => {
    if (controller.inFlight) {
      return
    }

    controller.inFlight = true
    controller.abort?.abort()

    const request = new AbortController()
    controller.abort = request

    try {
      const dtos = await fetchRunEvents(runId, {
        signal: request.signal,
        limit: EVENTS_RENDER_CAP,
        ...(initial || controller.lastSequence === undefined
          ? {}
          : { after: controller.lastSequence }),
      })

      if (!controller.mounted || request.signal.aborted) {
        return
      }

      appendEvents(
        controller,
        dtos.map((dto) => toRunEvent(dto)),
      )

      setState(readyState(controller))
    } catch (cause) {
      if (controller.mounted && !request.signal.aborted) {
        setState(failureState(controller, cause))
      }
    } finally {
      controller.inFlight = false
    }
  })

  useEffect(() => {
    const controller = createController()
    controllerRef.current = controller
    controller.mounted = true

    void load(controller, true)

    const tick = (): void => {
      if (controller.mounted && isVisible() && options?.active !== false) {
        void load(controller, false)
      }
    }

    controller.timer = setInterval(tick, options?.intervalMs ?? EVENTS_POLL_INTERVAL_MS)

    const unsubscribe = subscribeVisibility(() => {
      if (isVisible()) {
        tick()
      }
    })

    return () => {
      controller.mounted = false
      controller.abort?.abort()

      if (controller.timer !== undefined) {
        clearInterval(controller.timer)
      }

      unsubscribe()
    }
  }, [load, options?.active, options?.intervalMs, runId])

  const refresh = useEvent((): void => {
    if (controllerRef.current !== null) {
      void load(controllerRef.current, false)
    }
  })

  return { state, refresh }
}
