import {
  API_ERROR_CODES,
  ApiErrorEnvelope,
  HealthSchema,
  InstanceIdSchema,
  InstanceIdentitySchema,
  RunDtoSchema,
  RunIdSchema,
  apiError,
} from "@worca-next/contracts"
import type {
  ApiErrorBody,
  ApiErrorCode,
  Health,
  InstanceIdentity,
  RunDto,
  RunStatus,
} from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { MOCK_INSTANCE_ID, MOCK_SERVICE, MOCK_VERSION } from "./constants"

const decodeRunId = Schema.decodeSync(RunIdSchema)
const decodeInstanceId = Schema.decodeSync(InstanceIdSchema)

const encodeRun = Schema.encodeSync(Schema.toCodecJson(RunDtoSchema))
const encodeRuns = Schema.encodeSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))
const encodeHealth = Schema.encodeSync(Schema.toCodecJson(HealthSchema))
const encodeIdentity = Schema.encodeSync(Schema.toCodecJson(InstanceIdentitySchema))
const encodeError = Schema.encodeSync(ApiErrorEnvelope)

/** Contract-backed in-memory value of the health probe. */
export const MOCK_HEALTH: Health = { ok: true, service: MOCK_SERVICE }

/** Contract-backed in-memory value of the identity probe. */
export const MOCK_IDENTITY: InstanceIdentity = {
  instanceId: decodeInstanceId(MOCK_INSTANCE_ID),
  service: MOCK_SERVICE,
  version: MOCK_VERSION,
}

export type BuildRunInput = {
  readonly prompt: string
  readonly status?: RunStatus
  readonly createdAt?: DateTime.Utc
  readonly updatedAt?: DateTime.Utc
}

/** Builds a contract-typed run DTO; the wire encoder below produces the ISO
 *  strings the browser decodes with the same contract schema. */
export const buildRunDto = ({
  prompt,
  status = "waiting",
  createdAt = DateTime.makeUnsafe(new Date()),
  updatedAt = createdAt,
}: BuildRunInput): RunDto => ({
  id: decodeRunId(crypto.randomUUID()),
  prompt,
  status,
  createdAt,
  updatedAt,
})

export const errorBody = (code: ApiErrorCode, error: string, message?: string): ApiErrorBody =>
  apiError(code, error, message)

export const notFoundBody = (id: string): ApiErrorBody =>
  errorBody(API_ERROR_CODES.notFound, "not found", `run '${id}' not found`)

export const conflictBody = (): ApiErrorBody =>
  errorBody(API_ERROR_CODES.conflict, "conflict", "a run with this prompt is already active")

export const badRequestBody = (message: string): ApiErrorBody =>
  errorBody(API_ERROR_CODES.badRequest, "invalid request", message)

export const internalBody = (): ApiErrorBody =>
  errorBody(API_ERROR_CODES.internal, "internal error")

/** Wire payloads: every route below returns one of these encoders, so the
 *  contract test can decode exactly what the server sends. */
export const wireRun = (run: RunDto) => encodeRun(run)
export const wireRuns = (runs: ReadonlyArray<RunDto>) => encodeRuns(runs)
export const wireHealth = () => encodeHealth(MOCK_HEALTH)
export const wireIdentity = () => encodeIdentity(MOCK_IDENTITY)
export const wireError = (body: ApiErrorBody) => encodeError(body)

/** The mock-only control surface, kept outside the API contract on purpose. */
export type MockToggles = {
  /** Artificial delay in ms applied to `GET /api/runs` (loading state). */
  readonly runsDelayMs: number
  /** When set, `GET /api/runs` answers with this HTTP status (error state). */
  readonly runsErrorStatus: number | null
}

export const INITIAL_TOGGLES: MockToggles = { runsDelayMs: 0, runsErrorStatus: null }

/** Wire schema of the mock-only control body (`POST /api/__mock/toggles`). */
const MockTogglesInputSchema = Schema.Struct({
  runsDelayMs: Schema.optional(Schema.Finite),
  runsErrorStatus: Schema.optional(Schema.Union([Schema.Finite, Schema.Null])),
})

const decodeTogglesInput = Schema.decodeUnknownSync(Schema.toCodecJson(MockTogglesInputSchema))

export const parseTogglesInput = (body: unknown): Partial<MockToggles> => {
  const parsed = decodeTogglesInput(body)

  return {
    ...(parsed.runsDelayMs === undefined ? {} : { runsDelayMs: parsed.runsDelayMs }),
    ...(parsed.runsErrorStatus === undefined ? {} : { runsErrorStatus: parsed.runsErrorStatus }),
  }
}
