import { API_ERROR_CODES } from "@worca-next/contracts"
import type { ApiErrorCode } from "@worca-next/contracts"
import { Schema } from "effect"
import { MOCK_POLL_WINDOW_MS } from "../network"

/** Mock-only control surface, kept outside the API contract on purpose. */
export type MockToggles = {
  /** Artificial delay in ms applied to `GET /api/runs` (loading state). */
  readonly runsDelayMs: number
  /** When set, `GET /api/runs` fails with the envelope + status of this code. */
  readonly runsErrorCode: ApiErrorCode | null
  /** How long a polled run stays `working` (defaults to the mock window). */
  readonly pollWindowMs: number
  /** When set, `POST /api/runs` fails with the envelope + status of this code. */
  readonly createErrorCode: ApiErrorCode | null
  /** When set, pause/resume fail with the envelope of this code (e2e 409). */
  readonly controlErrorCode: ApiErrorCode | null
}

export const INITIAL_TOGGLES: MockToggles = {
  runsDelayMs: 0,
  runsErrorCode: null,
  pollWindowMs: MOCK_POLL_WINDOW_MS,
  createErrorCode: null,
  controlErrorCode: null,
}

const ApiErrorCodeSchema = Schema.Literals([
  API_ERROR_CODES.badRequest,
  API_ERROR_CODES.forbidden,
  API_ERROR_CODES.notFound,
  API_ERROR_CODES.conflict,
  API_ERROR_CODES.unprocessable,
  API_ERROR_CODES.internal,
] as const)

const MockTogglesInputSchema = Schema.Struct({
  runsDelayMs: Schema.optional(Schema.Finite),
  runsErrorCode: Schema.optional(Schema.Union([ApiErrorCodeSchema, Schema.Null])),
  pollWindowMs: Schema.optional(Schema.Finite),
  createErrorCode: Schema.optional(Schema.Union([ApiErrorCodeSchema, Schema.Null])),
  controlErrorCode: Schema.optional(Schema.Union([ApiErrorCodeSchema, Schema.Null])),
})

const decodeTogglesInput = Schema.decodeUnknownSync(Schema.toCodecJson(MockTogglesInputSchema))

/** Parses `POST /api/__mock/toggles`; unknown fields are ignored. */
export const parseTogglesInput = (body: unknown): Partial<MockToggles> => {
  const parsed = decodeTogglesInput(body)

  return {
    ...(parsed.runsDelayMs === undefined ? {} : { runsDelayMs: parsed.runsDelayMs }),
    ...(parsed.runsErrorCode === undefined ? {} : { runsErrorCode: parsed.runsErrorCode }),
    ...(parsed.pollWindowMs === undefined ? {} : { pollWindowMs: parsed.pollWindowMs }),
    ...(parsed.createErrorCode === undefined ? {} : { createErrorCode: parsed.createErrorCode }),
    ...(parsed.controlErrorCode === undefined ? {} : { controlErrorCode: parsed.controlErrorCode }),
  }
}
