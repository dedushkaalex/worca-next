import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { fetchRunArtifacts } from "@/modules/http"
import type { Artifact } from "../lib/artifact"
import { toArtifact } from "../lib/artifact"
import type { RunsError } from "../lib/run-error"
import { toRunsError } from "../lib/run-error"
import { isVisible, subscribeVisibility } from "./polling-visibility"

export const ARTIFACTS_POLL_INTERVAL_MS = 3000

export type RunArtifactsState =
  | { readonly kind: "loading" }
  | { readonly kind: "load-error"; readonly error: RunsError }
  | {
      readonly kind: "ready"
      readonly artifacts: ReadonlyArray<Artifact>
      readonly lastSuccessAt: Date
      readonly sync: "idle" | "paused"
    }

type Controller = {
  abort: AbortController | undefined
  timer: ReturnType<typeof setInterval> | undefined
  inFlight: boolean
  mounted: boolean
  artifacts: Artifact[]
  hasData: boolean
  lastSuccessAt: number | undefined
}

const createController = (): Controller => ({
  abort: undefined,
  timer: undefined,
  inFlight: false,
  mounted: false,
  artifacts: [],
  hasData: false,
  lastSuccessAt: undefined,
})

const applyArtifacts = (
  controller: Controller,
  artifacts: Artifact[],
  setState: (state: RunArtifactsState) => void,
): void => {
  controller.artifacts = artifacts
  controller.hasData = true
  controller.lastSuccessAt = Date.now()

  setState({
    kind: "ready",
    artifacts,
    lastSuccessAt: new Date(),
    sync: "idle",
  })
}

const failureState = (controller: Controller, cause: unknown): RunArtifactsState =>
  controller.hasData
    ? {
        kind: "ready",
        artifacts: controller.artifacts,
        lastSuccessAt: new Date(controller.lastSuccessAt ?? Date.now()),
        sync: "paused",
      }
    : { kind: "load-error", error: toRunsError(cause) }

export const useRunArtifacts = (
  runId: string,
  options?: { readonly intervalMs?: number | undefined; readonly active?: boolean },
): { readonly state: RunArtifactsState; readonly refresh: () => void } => {
  const [state, setState] = useState<RunArtifactsState>({ kind: "loading" })
  const controllerRef = useRef<Controller | null>(null)
  const activeRef = useRef(options?.active)

  useEffect(() => {
    activeRef.current = options?.active
  }, [options?.active])

  const load = useEvent(async (controller: Controller): Promise<void> => {
    if (controller.inFlight) {
      return
    }

    controller.inFlight = true
    controller.abort?.abort()

    const request = new AbortController()
    controller.abort = request

    try {
      const dtos = await fetchRunArtifacts(runId, { signal: request.signal })

      if (!controller.mounted || request.signal.aborted) {
        return
      }

      applyArtifacts(
        controller,
        dtos.map((dto) => toArtifact(dto)),
        setState,
      )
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

    void load(controller)

    const tick = (): void => {
      if (controller.mounted && isVisible() && activeRef.current !== false) {
        void load(controller)
      }
    }

    controller.timer = setInterval(tick, options?.intervalMs ?? ARTIFACTS_POLL_INTERVAL_MS)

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
      void load(controllerRef.current)
    }
  })

  return { state, refresh }
}
