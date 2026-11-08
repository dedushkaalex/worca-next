import { useEvent } from "@siberiacancode/reactuse"
import { useState } from "react"
import { Schema } from "effect"
import { createRun, HttpError } from "@/modules/http"
import type { CreateRunInput } from "@worca-next/contracts"
import type { Run } from "./run"
import { toRun } from "./to-run"

export type CreateRunFailure = {
  readonly kind: "field" | "engine" | "general"
  readonly message: string
}

const toFailure = (cause: unknown): CreateRunFailure => {
  if (cause instanceof HttpError) {
    if (cause.status === 400) {
      return { kind: "field", message: cause.detail ?? "Enter a task." }
    }

    if (cause.status === 422) {
      return {
        kind: "engine",
        message: cause.detail ?? "Real engines arrive with T5.2. Use the mock engine.",
      }
    }

    return { kind: "general", message: cause.message }
  }

  if (cause instanceof Schema.SchemaError) {
    return { kind: "general", message: "The server returned an unexpected response." }
  }

  return { kind: "general", message: "The server could not be reached." }
}

/** One create-run mutation for the form: no optimistic row, no retry loop. */
export const useCreateRun = (): {
  readonly isSubmitting: boolean
  readonly failure: CreateRunFailure | undefined
  readonly submit: (input: CreateRunInput) => Promise<Run | null>
  readonly clearFailure: () => void
} => {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [failure, setFailure] = useState<CreateRunFailure | undefined>()

  const submit = useEvent(async (input: CreateRunInput): Promise<Run | null> => {
    setIsSubmitting(true)
    setFailure(undefined)

    try {
      return toRun(await createRun(input))
    } catch (cause) {
      setFailure(toFailure(cause))

      return null
    } finally {
      setIsSubmitting(false)
    }
  })

  const clearFailure = useEvent((): void => {
    setFailure(undefined)
  })

  return { isSubmitting, failure, submit, clearFailure }
}
