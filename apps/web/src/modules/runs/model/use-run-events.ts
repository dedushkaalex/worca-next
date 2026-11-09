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
export const EVENTS_PAGE_SIZE = 200

export type RunEventsState =
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly events: ReadonlyArray<RunEvent>
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
      readonly hasOlder: boolean
      readonly announcement: string
    }

type Controller = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setInterval> | undefined
  inFlight: boolean
  mounted: boolean
  events: RunEvent[]
  lastSequence: number | undefined
  dropped: number
  hasData: boolean
  lastSuccessAt: number | undefined
}

const createController = (): Controller => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  mounted: false,
  events: [],
  lastSequence: undefined,
  dropped: 0,
  hasData: false,
  lastSuccessAt: undefined,
})

const appendEvents = (controller: Controller, incoming: ReadonlyArray<RunEvent>): number => {
  const known = new Set(controller.events.map((event) => event.id))
  let appended = 0

  for (const event of incoming) {
    if (!known.has(event.id)) {
      controller.events.push(event)
      known.add(event.id)
      appended += 1
    }
  }

  controller.events.sort((left, right) => left.sequence - right.sequence)

  if (controller.events.length > EVENTS_RENDER_CAP) {
    controller.dropped += controller.events.length - EVENTS_RENDER_CAP
  }

  controller.events = controller.events.slice(-EVENTS_RENDER_CAP)
  controller.lastSequence = controller.events.at(-1)?.sequence

  return appended
}

const readyState = (controller: Controller, appended: number): RunEventsState => ({
  kind: "ready",
  events: controller.events,
  lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
  sync: "idle",
  hasOlder: controller.dropped > 0,
  announcement: controller.hasData && appended > 0 ? `${appended} new event(s).` : "",
})

type PageRequest = {
  readonly runId: string
  readonly initial: boolean
  readonly signal: AbortSignal
  readonly cursor: number | undefined
  readonly pages?: number
}

const loadEventPages = async ({
  runId,
  initial,
  signal,
  cursor,
  pages = 0,
}: PageRequest): Promise<RunEvent[]> => {
  const dtos = await fetchRunEvents(runId, {
    signal,
    limit: EVENTS_PAGE_SIZE,
    ...(cursor === undefined ? {} : { after: cursor }),
  })

  const next = dtos.at(-1)?.sequence

  const drained = !initial || next === undefined || dtos.length < EVENTS_RENDER_CAP || pages >= 20

  if (drained) {
    return dtos.map((dto) => toRunEvent(dto))
  }

  return [
    ...dtos.map((dto) => toRunEvent(dto)),
    ...(await loadEventPages({ runId, initial, signal, cursor: next, pages: pages + 1 })),
  ]
}

const failureState = (controller: Controller, cause: unknown): RunEventsState =>
  controller.events.length === 0
    ? { kind: "load-error", error: toRunsError(cause) }
    : {
        kind: "ready",
        events: controller.events,
        lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
        sync: "paused",
        hasOlder: controller.dropped > 0,
        announcement: "",
      }

/** Persistent event log: cursor append (`after=last sequence`), 3 s polling,
 *  newest 200 events rendered. */
export const useRunEvents = (
  runId: string,
  options?: { readonly intervalMs?: number | undefined; readonly active?: boolean },
): { readonly state: RunEventsState; readonly refresh: () => void } => {
  const [state, setState] = useState<RunEventsState>({ kind: "loading" })
  const controllerRef = useRef<Controller | null>(null)
  const activeRef = useRef(options?.active)

  useEffect(() => {
    activeRef.current = options?.active
  }, [options?.active])

  const applyLoaded = useEvent((controller: Controller, events: RunEvent[]): void => {
    const hadData = controller.hasData
    const appended = appendEvents(controller, events)

    controller.hasData = true
    controller.lastSuccessAt = Date.now()
    setState(readyState(controller, hadData ? appended : 0))
  })

  const load = useEvent(async (controller: Controller, initial: boolean): Promise<void> => {
    if (controller.inFlight) {
      return
    }

    controller.inFlight = true
    controller.abort?.abort()

    const request = new AbortController()
    controller.abort = request

    try {
      const events = await loadEventPages({
        runId,
        initial,
        signal: request.signal,
        cursor: controller.lastSequence,
      })

      if (controller.mounted && !request.signal.aborted) {
        applyLoaded(controller, events)
      }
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
      if (controller.mounted && isVisible() && activeRef.current !== false) {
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
  }, [load, options?.intervalMs, runId])

  const refresh = useEvent((): void => {
    if (controllerRef.current !== null) {
      void load(controllerRef.current, false)
    }
  })

  return { state, refresh }
}
