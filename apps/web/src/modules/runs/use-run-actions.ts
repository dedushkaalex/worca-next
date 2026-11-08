import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import { cancelRun, createRun, HttpError } from "@/modules/http"
import { toRun } from "./to-run"
import type { Run } from "./run"

export type CancelOutcome =
  | { readonly kind: "cancelled"; readonly run: Run }
  | { readonly kind: "conflict" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error"; readonly message: string }

export type RetryOutcome =
  | { readonly kind: "created"; readonly run: Run }
  | { readonly kind: "error"; readonly message: string }

const failureMessage = (cause: unknown): string =>
  cause instanceof HttpError ? cause.message : "The server could not be reached."

/** Mutations for the detail page: cancel (authoritative DTO) and retry
 *  (creates a NEW run from the same prompt; never mutates the failed row). */
export const useRunActions = (): {
  readonly isCancelling: boolean
  readonly isRetrying: boolean
  readonly retryError: string | undefined
  readonly cancel: (id: string) => Promise<CancelOutcome>
  readonly retry: (prompt: string) => Promise<RetryOutcome>
} => {
  const [isCancelling, setIsCancelling] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | undefined>()

  const cancel = useEvent(async (id: string): Promise<CancelOutcome> => {
    setIsCancelling(true)

    try {
      return { kind: "cancelled", run: toRun(await cancelRun(id)) }
    } catch (cause) {
      if (cause instanceof HttpError && cause.status === 404) {
        return { kind: "not-found" }
      }

      if (cause instanceof HttpError && cause.status === 409) {
        return { kind: "conflict" }
      }

      return { kind: "error", message: failureMessage(cause) }
    } finally {
      setIsCancelling(false)
    }
  })

  const retry = useEvent(async (prompt: string): Promise<RetryOutcome> => {
    setIsRetrying(true)
    setRetryError(undefined)

    try {
      return { kind: "created", run: toRun(await createRun({ prompt })) }
    } catch (cause) {
      const message = failureMessage(cause)

      setRetryError(message)

      return { kind: "error", message }
    } finally {
      setIsRetrying(false)
    }
  })

  return { isCancelling, isRetrying, retryError, cancel, retry }
}
