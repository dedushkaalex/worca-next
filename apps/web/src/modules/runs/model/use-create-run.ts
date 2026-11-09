import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState } from "react"
import { API_ERROR_CODES } from "@worca-next/contracts"
import { createRun } from "@/modules/http"
import type { CreateRunInput } from "@worca-next/contracts"
import type { Run } from "../lib/run"
import { toRunsError } from "../lib/run-error"
import { toRun } from "../lib/to-run"

export type CreateRunFailure = {
  readonly kind: "field" | "engine" | "general"
  readonly message: string
  readonly code?: string | undefined
  readonly detail?: string | undefined
}

/** One error taxonomy (`run-error.ts`) for every HTTP failure; the form only
 *  adds the field/engine split on top of the envelope status/code. */
const toFailure = (cause: unknown): CreateRunFailure => {
  const error = toRunsError(cause)
  const base = { code: error.code, detail: error.detail }

  if (error.code === API_ERROR_CODES.badRequest) {
    return { kind: "field", message: error.detail ?? error.message, ...base }
  }

  if (error.code === API_ERROR_CODES.unprocessable) {
    return {
      kind: "engine",
      message: error.detail ?? "Real engines arrive with T5.2. Use the mock engine.",
      ...base,
    }
  }

  return { kind: "general", message: error.message, ...base }
}

/** One create-run mutation for the form: no optimistic row, no retry loop. */
export const useCreateRun = (): {
  readonly isSubmitting: boolean
  readonly failure: CreateRunFailure | undefined
  readonly submit: (input: CreateRunInput) => Promise<Run | null>
  readonly clearFailure: () => void
  /** False after the form unmounted; late successes must not navigate. */
  readonly isActive: () => boolean
} => {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [failure, setFailure] = useState<CreateRunFailure | undefined>()
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const submit = useEvent(async (input: CreateRunInput): Promise<Run | null> => {
    abortRef.current?.abort()

    const controller = new AbortController()

    abortRef.current = controller
    setIsSubmitting(true)
    setFailure(undefined)

    try {
      return toRun(await createRun(input, { signal: controller.signal }))
    } catch (cause) {
      if (!controller.signal.aborted && mountedRef.current) {
        setFailure(toFailure(cause))
      }

      return null
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false)
      }
    }
  })

  const clearFailure = useEvent((): void => {
    setFailure(undefined)
  })

  const isActive = useEvent((): boolean => mountedRef.current)

  return { isSubmitting, failure, submit, clearFailure, isActive }
}
