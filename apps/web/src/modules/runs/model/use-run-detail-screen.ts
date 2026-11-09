import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { getWebEnv } from "@/common/config/env"
import { ROUTES } from "@/common/config/routes"
import type { Run } from "../lib/run"
import { newestTimestamp, runDetailHeading } from "../lib/run-detail"
import type { RunDetailState } from "./use-run"
import { useRun } from "./use-run"
import { useRunActions } from "./use-run-actions"
import { useRunDetailActions } from "./use-run-detail-actions"

const EPOCH = new Date(0)

type StartedNavigationState = { readonly started: true }

const isStartedNavigationState = (value: unknown): value is StartedNavigationState =>
  typeof value === "object" && value !== null && "started" in value && value.started === true

const titleFor = (run: Run | null): string =>
  run === null ? "Run · Worca" : `Run ${run.id.slice(0, 8)} · Worca`

type DerivedScreen = {
  readonly run: Run | null
  readonly now: Date
  readonly runLoaded: boolean
  readonly refreshedAt: Date
}

const deriveScreen = (state: RunDetailState): DerivedScreen => {
  const run = state.kind === "ready" ? state.run : null

  return {
    run,
    now: state.kind === "ready" ? state.lastSuccessAt : EPOCH,
    runLoaded: run !== null,
    refreshedAt: state.kind === "ready" ? state.lastSuccessAt : EPOCH,
  }
}

/** Document title + focus-on-route-change effects, kept out of the render. */
export const useRunDetailDocument = (
  run: Run | null,
  runLoaded: boolean,
  headingRef: React.RefObject<HTMLHeadingElement | null>,
): void => {
  useEffect(() => {
    document.title = titleFor(run)
  }, [run])

  useEffect(() => {
    if (runLoaded) {
      headingRef.current?.focus()
    }
  }, [runLoaded, headingRef])
}

/** A 30 s clock so `Updated N ago` keeps aging after polling stops; without it
 *  a terminal page would keep claiming `just now` forever. */
const useDetailClock = (fallback: Date): Date => {
  const [clockNow, setClockNow] = useState<Date | undefined>()

  useEffect(() => {
    const timer = setInterval(() => {
      setClockNow(new Date())
    }, 30_000)

    return () => {
      clearInterval(timer)
    }
  }, [])

  return newestTimestamp(clockNow, fallback)
}

/** All state, effects and handlers for the detail page; the view is render-only. */
export const useRunDetailScreen = (id: string) => {
  const location = useLocation()
  const navigate = useNavigate()
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)

  const detailInterval = getWebEnv().runDetailPollIntervalMs

  const { state, refresh, applyRun, applyNotFound, isRefreshing, announcement } = useRun(
    id,
    detailInterval === undefined ? {} : { intervalMs: detailInterval },
  )

  const { isCancelling, isRetrying, isPausing, isResuming, cancel, retry, pause, resume } =
    useRunActions()

  const derived = deriveScreen(state)
  const { run, runLoaded, refreshedAt } = derived
  const now = useDetailClock(derived.now)

  useRunDetailDocument(run, runLoaded, h1Ref)

  const navigateToRun = useEvent((newId: string): void => {
    void navigate(ROUTES.run(newId), { state: { started: true } })
  })

  const actions = useRunDetailActions({
    run,
    cancel,
    retry,
    pause,
    resume,
    onCancelled: (cancelled) => {
      applyRun(cancelled)
      h1Ref.current?.focus()
    },
    onChanged: applyRun,
    onNavigate: navigateToRun,
    onRefresh: refresh,
    onRestoreFocus: () => {
      cancelButtonRef.current?.focus()
    },
    onRestoreHeading: () => {
      h1Ref.current?.focus()
    },
    onNotFound: applyNotFound,
  })

  return {
    state,
    run,
    now,
    refreshedAt,
    h1: runDetailHeading(run, state.kind === "not-found" ? "not-found" : "ready"),
    h1Ref,
    cancelButtonRef,
    isRefreshing,
    announcement,
    isCancelling,
    isRetrying,
    isPausing,
    isResuming,
    notice:
      actions.notice === ""
        ? isStartedNavigationState(location.state)
          ? "New run started."
          : ""
        : actions.notice,
    actionError: actions.actionError,
    dialogOpen: actions.dialogOpen,
    requestCancel: actions.requestCancel,
    closeDialog: actions.closeDialog,
    confirmCancel: actions.confirmCancel,
    confirmRetry: actions.confirmRetry,
    requestPause: actions.requestPause,
    requestResume: actions.requestResume,
    refresh,
  }
}
