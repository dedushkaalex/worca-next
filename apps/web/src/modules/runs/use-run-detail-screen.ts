import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import type { Run } from "./run"
import { runDetailHeading, runHeadline } from "./run-detail"
import type { RunDetailState } from "./use-run"
import { useRun } from "./use-run"
import { useRunActions } from "./use-run-actions"
import { useRunDetailActions } from "./use-run-detail-actions"

const EPOCH = new Date(0)

type StartedNavigationState = { readonly started: true }

const isStartedNavigationState = (value: unknown): value is StartedNavigationState =>
  typeof value === "object" && value !== null && "started" in value && value.started === true

const titleFor = (headline: string | undefined): string =>
  headline === undefined ? "Run · Runs · Worca" : `${headline} · Runs · Worca`

type DerivedScreen = {
  readonly run: Run | null
  readonly now: Date
  readonly headline: string | undefined
  readonly runLoaded: boolean
}

const deriveScreen = (state: RunDetailState): DerivedScreen => {
  const run = state.kind === "ready" ? state.run : null

  return {
    run,
    now: state.kind === "ready" ? state.lastSuccessAt : EPOCH,
    headline: run === null ? undefined : runHeadline(run.title),
    runLoaded: run !== null,
  }
}

/** Document title + focus-on-route-change effects, kept out of the render. */
export const useRunDetailDocument = (
  headline: string | undefined,
  runLoaded: boolean,
  headingRef: React.RefObject<HTMLHeadingElement | null>,
): void => {
  useEffect(() => {
    document.title = titleFor(headline)
  }, [headline])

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

  return clockNow ?? fallback
}

/** All state, effects and handlers for the detail page; the view is render-only. */
export const useRunDetailScreen = (id: string) => {
  const location = useLocation()
  const navigate = useNavigate()
  const h1Ref = useRef<HTMLHeadingElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)

  const { state, refresh, applyRun, isRefreshing, announcement } = useRun(id)
  const { isCancelling, isRetrying, retryError, cancel, retry } = useRunActions()

  const derived = deriveScreen(state)
  const { run, headline, runLoaded } = derived
  const now = useDetailClock(derived.now)

  useRunDetailDocument(headline, runLoaded, h1Ref)

  const navigateToRun = useEvent((newId: string): void => {
    void navigate(ROUTES.run(newId), { state: { started: true } })
  })

  const startedNotice = isStartedNavigationState(location.state)

  const actions = useRunDetailActions({
    run,
    cancel,
    retry,
    onCancelled: (cancelled) => {
      applyRun(cancelled)
      h1Ref.current?.focus()
    },
    onNavigate: navigateToRun,
    onRefresh: refresh,
    onRestoreFocus: () => {
      cancelButtonRef.current?.focus()
    },
  })

  const h1 = runDetailHeading(run, state.kind === "not-found" ? "not-found" : "ready")

  return {
    state,
    run,
    now,
    h1,
    h1Ref,
    cancelButtonRef,
    isRefreshing,
    announcement,
    isCancelling,
    isRetrying,
    retryError,
    notice: actions.notice === "" ? (startedNotice ? "New run started." : "") : actions.notice,
    actionError: actions.actionError,
    dialogOpen: actions.dialogOpen,
    requestCancel: actions.requestCancel,
    closeDialog: actions.closeDialog,
    confirmCancel: actions.confirmCancel,
    confirmRetry: actions.confirmRetry,
    refresh,
  }
}
