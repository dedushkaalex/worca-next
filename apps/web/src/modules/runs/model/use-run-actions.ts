import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import { cancelRun, createRun, HttpError, pauseRun, resumeRun } from "@/modules/http"
import type { RunDto } from "@worca-next/contracts"
import { toRunsError } from "../lib/run-error"
import { toRun } from "../lib/to-run"
import type { Run } from "../lib/run"

export type CancelOutcome =
  | { readonly kind: "cancelled"; readonly run: Run }
  | { readonly kind: "conflict" }
  | { readonly kind: "conflict-stale" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error"; readonly message: string }

export type ControlOutcome =
  | { readonly kind: "updated"; readonly run: Run }
  | { readonly kind: "conflict" }
  | { readonly kind: "conflict-stale" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error"; readonly message: string }

export type RetryOutcome =
  | { readonly kind: "created"; readonly run: Run }
  | { readonly kind: "error"; readonly message: string }

const failureMessage = (cause: unknown): string => toRunsError(cause).message

/** Both 409s share `CONFLICT`; the stable retry message distinguishes a lost
 *  compare-and-set from an illegal transition (docs/api/RUNS.md). */
const STALE_WRITE_MARKER = "changed while the request was applied"

const controlFailure = (cause: unknown): ControlOutcome => {
  if (cause instanceof HttpError && cause.status === 404) {
    return { kind: "not-found" }
  }

  if (cause instanceof HttpError && cause.status === 409) {
    return {
      kind:
        cause.detail !== undefined && cause.detail.includes(STALE_WRITE_MARKER)
          ? "conflict-stale"
          : "conflict",
    }
  }

  return { kind: "error", message: failureMessage(cause) }
}

const runControl = async (request: () => Promise<RunDto>): Promise<ControlOutcome> => {
  try {
    return { kind: "updated", run: toRun(await request()) }
  } catch (cause) {
    return controlFailure(cause)
  }
}

/** Mutations for the detail page: cancel, retry (creates a NEW run from the same
 *  prompt), pause and resume (authoritative DTOs). */
export const useRunActions = (): {
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly isPausing: boolean
  readonly isResuming: boolean
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
  readonly pause: (id: string) => Promise<ControlOutcome>
  readonly resume: (id: string) => Promise<ControlOutcome>
} => {
  const [isCancelling, setIsCancelling] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [isPausing, setIsPausing] = useState(false)
  const [isResuming, setIsResuming] = useState(false)

  const cancel = useEvent(async (id: string): Promise<CancelOutcome> => {
    setIsCancelling(true)

    try {
      return { kind: "cancelled", run: toRun(await cancelRun(id)) }
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 404) {
        return { kind: "not-found" }
      }

      if (cause instanceof HttpError && cause.status === 409) {
        return {
          kind:
            cause.detail !== undefined && cause.detail.includes(STALE_WRITE_MARKER)
              ? "conflict-stale"
              : "conflict",
        }
      }

      return { kind: "error", message: failureMessage(cause) }
    } finally {
      setIsCancelling(false)
    }
  })

  const retry = useEvent(async (prompt: string): Promise<RetryOutcome> => {
    setIsRetrying(true)

    try {
      return { kind: "created", run: toRun(await createRun({ prompt, mock: true })) }
    } catch (cause) {
      return { kind: "error", message: failureMessage(cause) }
    } finally {
      setIsRetrying(false)
    }
  })

  const pause = useEvent(async (id: string): Promise<ControlOutcome> => {
    setIsPausing(true)

    try {
      return await runControl(() => pauseRun(id))
    } finally {
      setIsPausing(false)
    }
  })

  const resume = useEvent(async (id: string): Promise<ControlOutcome> => {
    setIsResuming(true)

    try {
      return await runControl(() => resumeRun(id))
    } finally {
      setIsResuming(false)
    }
  })

  return { isCancelling, isRetrying, isPausing, isResuming, cancel, retry, pause, resume }
}
