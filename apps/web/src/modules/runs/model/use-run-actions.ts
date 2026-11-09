import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import { cancelRun, createRun, HttpError } from "@/modules/http"
import { toRunsError } from "../lib/run-error"
import { toRun } from "../lib/to-run"
import type { Run } from "../lib/run"

export type CancelOutcome =
  | { readonly kind: "cancelled"; readonly run: Run }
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

/** Mutations for the detail page: cancel (authoritative DTO) and retry
 *  (creates a NEW run from the same prompt; never mutates the failed row). */
export const useRunActions = (): {
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
} => {
  const [isCancelling, setIsCancelling] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)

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

  return { isCancelling, isRetrying, cancel, retry }
}
