import { ApiErrorEnvelope, HealthSchema, RunDtoSchema } from "@worca-next/contracts"
import type { ApiErrorBody, Health, RunDto } from "@worca-next/contracts"
import { Schema } from "effect"
import { getWebEnv } from "@/common/config/env"

/** A failed HTTP call. `status` is `0` when the request never reached the
 *  server (network error, abort aside). `code`/`detail` come from the contract
 *  error envelope through the canonical JSON codec; decode failures surface as
 *  the Effect Schema error, so bad payloads are never silently trusted. */
export class HttpError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly detail: string | undefined

  constructor(
    status: number,
    message: string,
    options?: ErrorOptions & {
      readonly code?: string | undefined
      readonly detail?: string | undefined
    },
  ) {
    super(message, options)
    this.name = "HttpError"
    this.status = status
    this.code = options?.code
    this.detail = options?.detail
  }
}

const REQUEST_HEADERS = { accept: "application/json" } as const

/** The contract schemas describe the in-memory shape, so the wire payload
 *  goes through the canonical JSON codec: it turns ISO date strings back into
 *  `DateTime.Utc` and keeps the decoded value inside the contract type. */
const decodeRuns = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))
const decodeHealth = Schema.decodeUnknownSync(Schema.toCodecJson(HealthSchema))
const decodeErrorEnvelope = Schema.decodeUnknownSync(Schema.toCodecJson(ApiErrorEnvelope))

const isAbort = (cause: unknown): boolean =>
  cause instanceof DOMException && cause.name === "AbortError"

const readEnvelope = (payload: unknown): ApiErrorBody | undefined => {
  if (payload === undefined) {
    return undefined
  }

  try {
    return decodeErrorEnvelope(payload)
  } catch {
    return undefined
  }
}

const fetchOrThrow = async (url: string, signal?: AbortSignal): Promise<Response> => {
  try {
    return await fetch(
      url,
      signal === undefined ? { headers: REQUEST_HEADERS } : { headers: REQUEST_HEADERS, signal },
    )
  } catch (cause) {
    if (isAbort(cause)) {
      throw cause
    }

    throw new HttpError(0, "The server could not be reached", { cause, code: "NETWORK" })
  }
}

type ParsedBody = {
  readonly payload: unknown
  readonly parsed: boolean
}

const parseBody = async (response: Response): Promise<ParsedBody> => {
  try {
    return { payload: await response.json(), parsed: true }
  } catch {
    return { payload: undefined, parsed: false }
  }
}

const errorForResponse = (response: Response, body: ParsedBody, path: string): HttpError => {
  const envelope = body.parsed ? readEnvelope(body.payload) : undefined

  return new HttpError(
    response.status,
    envelope?.message ??
      envelope?.error ??
      `Request to ${path} failed with HTTP ${response.status}`,
    envelope === undefined ? undefined : { code: envelope.code, detail: envelope.message },
  )
}

const requestJson = async (path: string, signal?: AbortSignal): Promise<unknown> => {
  const response = await fetchOrThrow(`${getWebEnv().apiBaseUrl}${path}`, signal)
  const body = await parseBody(response)

  if (!response.ok) {
    throw errorForResponse(response, body, path)
  }

  if (!body.parsed) {
    throw new HttpError(response.status, `Response from ${path} is not valid JSON`)
  }

  return body.payload
}

/** Lists runs. The payload is decoded with the shared contract schema at this
 *  boundary; `modules/runs` then maps the DTOs to its client model. */
export const fetchRuns = async (options?: {
  readonly signal?: AbortSignal
}): Promise<ReadonlyArray<RunDto>> => decodeRuns(await requestJson("/runs", options?.signal))

/** Reads the API health probe used by deployment checks. */
export const fetchHealth = async (): Promise<Health> => decodeHealth(await requestJson("/health"))
