import {
  ApiErrorEnvelope,
  ArtifactDtoSchema,
  HealthSchema,
  RunDtoSchema,
  RunEventDtoSchema,
  StepDtoSchema,
} from "@worca-next/contracts"
import type {
  ApiErrorBody,
  ArtifactDto,
  CreateRunInput,
  Health,
  RunDto,
  RunEventDto,
  StepDto,
} from "@worca-next/contracts"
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
const decodeEvents = Schema.decodeUnknownSync(Schema.toCodecJson(Schema.Array(RunEventDtoSchema)))

const decodeArtifacts = Schema.decodeUnknownSync(
  Schema.toCodecJson(Schema.Array(ArtifactDtoSchema)),
)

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

/** One page of persisted events after a cursor (ascending sequence). */
export const fetchRunEvents = async (
  id: string,
  options?: { readonly after?: number; readonly limit?: number; readonly signal?: AbortSignal },
): Promise<ReadonlyArray<RunEventDto>> => {
  const query = new URLSearchParams()

  if (options?.after !== undefined) {
    query.set("after", String(options.after))
  }

  if (options?.limit !== undefined) {
    query.set("limit", String(options.limit))
  }

  const suffix = query.size === 0 ? "" : `?${query.toString()}`

  return decodeEvents(
    await requestJson(`/runs/${encodeURIComponent(id)}/events${suffix}`, {
      signal: options?.signal,
    }),
  )
}

/** Artifact metadata list, newest-first by the API contract. */
export const fetchRunArtifacts = async (
  id: string,
  options?: { readonly signal?: AbortSignal },
): Promise<ReadonlyArray<ArtifactDto>> =>
  decodeArtifacts(
    await requestJson(`/runs/${encodeURIComponent(id)}/artifacts`, { signal: options?.signal }),
  )

export type ArtifactContent = {
  readonly text: string
  readonly contentType: string
  readonly sha256: string | undefined
}

/** Raw artifact bytes (text-decoded). The caller decides whether to render or
 *  offer a download based on media type and size. */
export const fetchArtifactContent = async (
  id: string,
  artifactId: string,
  options?: { readonly signal?: AbortSignal },
): Promise<ArtifactContent> => {
  const response = await fetchOrThrow(
    `${getWebEnv().apiBaseUrl}/runs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(artifactId)}/content`,
    { signal: options?.signal },
  )

  if (!response.ok) {
    throw errorForResponse(response, await parseBody(response))
  }

  const raw = await response.text()
  // Only the mock server opts in with a marker: it JSON-encodes its `data`, so
  // a raw body arrives as a quoted JSON string. A real artifact that happens to
  // be a JSON string is returned byte-for-byte.
  let text = raw

  if (response.headers.get("x-worca-mock-encoded") === "1" && raw.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(raw)

      if (typeof parsed === "string") {
        text = parsed
      }
    } catch {
      // Not a quoted JSON string — keep the raw bytes.
    }
  }

  return {
    text,
    contentType: response.headers.get("content-type") ?? "text/plain",
    sha256: response.headers.get("x-worca-sha256") ?? undefined,
  }
}

/** Same-origin content URL for a download link (`download` attr). */
export const artifactContentUrl = (id: string, artifactId: string): string =>
  `${getWebEnv().apiBaseUrl}/runs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(artifactId)}/content`
