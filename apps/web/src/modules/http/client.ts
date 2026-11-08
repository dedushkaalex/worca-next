import { HealthSchema, RunDtoSchema } from "@worca-next/contracts"
import type { Health, RunDto } from "@worca-next/contracts"
import { Schema } from "effect"
import { getWebEnv } from "@/common/config/env"

/** A failed HTTP call. `status` is `0` when the request never reached the
 *  server (network error, abort aside). Decode failures surface as the
 *  Effect Schema error, so bad payloads are never silently trusted. */
export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "HttpError"
    this.status = status
  }
}

const REQUEST_HEADERS = { accept: "application/json" } as const

/** The contract schemas describe the in-memory shape, so the wire payload
 *  goes through the canonical JSON codec: it turns ISO date strings back into
 *  `DateTime.Utc` and keeps the decoded value inside the contract type. */
const decodeRuns = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))
const decodeHealth = Schema.decodeUnknownSync(Schema.toCodecJson(HealthSchema))

const isAbort = (cause: unknown): boolean =>
  cause instanceof DOMException && cause.name === "AbortError"

const requestJson = async (path: string, signal?: AbortSignal): Promise<unknown> => {
  const url = `${getWebEnv().apiBaseUrl}${path}`
  let response: Response

  try {
    response = await fetch(
      url,
      signal === undefined ? { headers: REQUEST_HEADERS } : { headers: REQUEST_HEADERS, signal },
    )
  } catch (cause) {
    if (isAbort(cause)) {
      throw cause
    }

    throw new HttpError(0, `Network request to ${path} failed`, { cause })
  }

  if (!response.ok) {
    throw new HttpError(response.status, `Request to ${path} failed with HTTP ${response.status}`)
  }

  try {
    return await response.json()
  } catch (cause) {
    throw new HttpError(response.status, `Response from ${path} is not valid JSON`, { cause })
  }
}

/** Lists runs. The payload is decoded with the shared contract schema at this
 *  boundary; `modules/runs` then maps the DTOs to its client model. */
export const fetchRuns = async (options?: {
  readonly signal?: AbortSignal
}): Promise<ReadonlyArray<RunDto>> => decodeRuns(await requestJson("/runs", options?.signal))

/** Reads the API health probe used by deployment checks. */
export const fetchHealth = async (): Promise<Health> => decodeHealth(await requestJson("/health"))
