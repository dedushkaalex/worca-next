import { ApiErrorEnvelope, HealthSchema, RunDtoSchema, StepDtoSchema } from "@worca-next/contracts"
import type { ApiErrorBody, CreateRunInput, Health, RunDto, StepDto } from "@worca-next/contracts"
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
const decodeRun = Schema.decodeUnknownSync(Schema.toCodecJson(RunDtoSchema))
const decodeSteps = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(StepDtoSchema)))
const decodeHealth = Schema.decodeUnknownSync(Schema.toCodecJson(HealthSchema))
const decodeErrorEnvelope = Schema.decodeUnknownSync(Schema.toCodecJson(ApiErrorEnvelope))

type RequestInitOptions = {
  readonly signal?: AbortSignal | undefined
  readonly method?: "GET" | "POST" | undefined
  readonly body?: unknown
}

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

const requestInitFor = (options?: RequestInitOptions): RequestInit => {
  const headers =
    options?.body === undefined
      ? REQUEST_HEADERS
      : { ...REQUEST_HEADERS, "content-type": "application/json" }

  return {
    headers,
    ...(options?.method === undefined ? {} : { method: options.method }),
    ...(options?.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
  }
}

const fetchOrThrow = async (url: string, options?: RequestInitOptions): Promise<Response> => {
  try {
    return await fetch(url, requestInitFor(options))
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
  readonly error?: unknown
}

const parseBody = async (response: Response): Promise<ParsedBody> => {
  try {
    return { payload: await response.json(), parsed: true }
  } catch (cause) {
    return { payload: undefined, parsed: false, error: cause }
  }
}

const errorForResponse = (response: Response, body: ParsedBody): HttpError => {
  const envelope = body.parsed ? readEnvelope(body.payload) : undefined

  return new HttpError(
    response.status,
    envelope?.error ?? "The request failed.",
    envelope === undefined ? undefined : { code: envelope.code, detail: envelope.message },
  )
}

const requestJson = async (path: string, options?: RequestInitOptions): Promise<unknown> => {
  const response = await fetchOrThrow(`${getWebEnv().apiBaseUrl}${path}`, options)
  const body = await parseBody(response)

  if (!response.ok) {
    throw errorForResponse(response, body)
  }

  if (!body.parsed) {
    throw new HttpError(response.status, "The response was not valid JSON.", { cause: body.error })
  }

  return body.payload
}

/** Lists runs. The payload is decoded with the shared contract schema at this
 *  boundary; `modules/runs` then maps the DTOs to its client model. */
export const fetchRuns = async (options?: {
  readonly signal?: AbortSignal
}): Promise<ReadonlyArray<RunDto>> =>
  decodeRuns(await requestJson("/runs", { signal: options?.signal }))

/** One run for the detail page; an unknown id surfaces as `HttpError` 404. */
export const fetchRun = async (
  id: string,
  options?: { readonly signal?: AbortSignal },
): Promise<RunDto> =>
  decodeRun(await requestJson(`/runs/${encodeURIComponent(id)}`, { signal: options?.signal }))

/** Creates a run; used by retry (a NEW run, never an in-place mutation). */
export const createRun = async (
  input: CreateRunInput,
  options?: { readonly signal?: AbortSignal },
): Promise<RunDto> =>
  decodeRun(await requestJson("/runs", { method: "POST", body: input, signal: options?.signal }))

/** Cancels a live run; the response body is the authoritative updated DTO. */
export const cancelRun = async (id: string): Promise<RunDto> =>
  decodeRun(await requestJson(`/runs/${encodeURIComponent(id)}/cancel`, { method: "POST" }))

/** Ordered steps snapshot (`GET /runs/:id/steps`, oldest first). */
export const fetchRunSteps = async (
  id: string,
  options?: { readonly signal?: AbortSignal },
): Promise<ReadonlyArray<StepDto>> =>
  decodeSteps(
    await requestJson(`/runs/${encodeURIComponent(id)}/steps`, { signal: options?.signal }),
  )

/** Pause a starting/working run; the response is the authoritative DTO. */
export const pauseRun = async (id: string): Promise<RunDto> =>
  decodeRun(await requestJson(`/runs/${encodeURIComponent(id)}/pause`, { method: "POST" }))

/** Resume a paused run; the response is the pre-start authoritative DTO. */
export const resumeRun = async (id: string): Promise<RunDto> =>
  decodeRun(await requestJson(`/runs/${encodeURIComponent(id)}/resume`, { method: "POST" }))

/** Reads the API health probe used by deployment checks. */
export const fetchHealth = async (): Promise<Health> => decodeHealth(await requestJson("/health"))
