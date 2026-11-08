import { Schema } from "effect"
import { HttpError } from "@/modules/http"

/** One error shape for the list and detail surfaces; `status: 0` means the
 *  request never reached the server, `code` keeps the contract envelope code. */
export type RunsError = {
  readonly status: number
  readonly message: string
  readonly code?: string
  readonly detail?: string
}

export const toRunsError = (cause: unknown): RunsError => {
  if (cause instanceof Schema.SchemaError) {
    return { status: 0, message: "The server returned an unexpected response.", code: "DECODE" }
  }

  if (cause instanceof HttpError) {
    return {
      status: cause.status,
      message: cause.message,
      ...(cause.code === undefined ? {} : { code: cause.code }),
      ...(cause.detail === undefined ? {} : { detail: cause.detail }),
    }
  }

  return { status: 0, message: "The server could not be reached" }
}
