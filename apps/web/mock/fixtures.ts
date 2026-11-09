import {
  API_ERROR_CODES,
  API_ERROR_STATUS_BY_CODE,
  ApiErrorEnvelope,
  HealthSchema,
  InstanceIdSchema,
  InstanceIdentitySchema,
  ArtifactDtoSchema,
  RunDtoSchema,
  RunEventDtoSchema,
  RunIdSchema,
  WorkflowIdSchema,
  ArtifactIdSchema,
  StepDtoSchema,
  StepIdSchema,
  apiError,
} from "@worca-next/contracts"
import type {
  ApiErrorBody,
  ArtifactDto,
  ArtifactKind,
  RunEventDto,
  StepDto,
  ApiErrorCode,
  Health,
  InstanceIdentity,
  RunDto,
  RunStatus,
  WorkflowId,
} from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { MOCK_INSTANCE_ID, MOCK_SERVICE, MOCK_VERSION } from "../network"

const decodeRunId = Schema.decodeSync(RunIdSchema)
const decodeStepId = Schema.decodeSync(StepIdSchema)
const decodeArtifactId = Schema.decodeSync(ArtifactIdSchema)
const decodeWorkflowId = Schema.decodeSync(WorkflowIdSchema)

export const newWorkflowId = (): WorkflowId => decodeWorkflowId(crypto.randomUUID())
const decodeInstanceId = Schema.decodeSync(InstanceIdSchema)

const encodeRun = Schema.encodeSync(Schema.toCodecJson(RunDtoSchema))
const encodeRuns = Schema.encodeSync(Schema.toCodecJson(Schema.Array(RunDtoSchema)))
const encodeSteps = Schema.encodeSync(Schema.toCodecJson(Schema.Array(StepDtoSchema)))
const encodeEvents = Schema.encodeSync(Schema.toCodecJson(Schema.Array(RunEventDtoSchema)))
const encodeArtifacts = Schema.encodeSync(Schema.toCodecJson(Schema.Array(ArtifactDtoSchema)))
const encodeHealth = Schema.encodeSync(Schema.toCodecJson(HealthSchema))
const encodeIdentity = Schema.encodeSync(Schema.toCodecJson(InstanceIdentitySchema))
const encodeError = Schema.encodeSync(Schema.toCodecJson(ApiErrorEnvelope))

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
  readonly startedAt?: DateTime.Utc
  readonly finishedAt?: DateTime.Utc
  readonly workflowId?: WorkflowId | undefined
  readonly graphSnapshotHash?: string | undefined
}

/** Builds a contract-typed run DTO; the wire encoder below produces the ISO
 *  strings the browser decodes with the same contract schema. */
export const buildRunDto = ({
  prompt,
  status = "waiting",
  createdAt = DateTime.makeUnsafe(new Date()),
  updatedAt = createdAt,
  startedAt,
  finishedAt,
  workflowId,
  graphSnapshotHash,
}: BuildRunInput): RunDto => ({
  id: decodeRunId(crypto.randomUUID()),
  prompt,
  status,
  createdAt,
  updatedAt,
  ...(startedAt === undefined ? {} : { startedAt }),
  ...(finishedAt === undefined ? {} : { finishedAt }),
  ...(workflowId === undefined ? {} : { workflowId }),
  ...(graphSnapshotHash === undefined ? {} : { graphSnapshotHash }),
})

export const errorBody = (code: ApiErrorCode, error: string, message?: string): ApiErrorBody =>
  apiError(code, error, message)

export const notFoundBody = (id: string): ApiErrorBody =>
  errorBody(API_ERROR_CODES.notFound, "not found", `run '${id}' not found`)

export const conflictBody = (): ApiErrorBody =>
  errorBody(API_ERROR_CODES.conflict, "conflict", "a run with this prompt is already active")

export const cancelConflictBody = (id: string, status: RunStatus): ApiErrorBody =>
  errorBody(
    API_ERROR_CODES.conflict,
    "conflict",
    `run '${id}' cannot cancel from status '${status}'`,
  )

export const cannotControlBody = (
  action: "pause" | "resume",
  id: string,
  status: string,
): ApiErrorBody =>
  errorBody(
    API_ERROR_CODES.conflict,
    "conflict",
    `run '${id}' cannot ${action} from status '${status}'`,
  )

export const badRequestBody = (message: string): ApiErrorBody =>
  errorBody(API_ERROR_CODES.badRequest, "invalid request", message)

export const internalBody = (): ApiErrorBody =>
  errorBody(API_ERROR_CODES.internal, "internal error")

export const unprocessableBody = (message: string): ApiErrorBody =>
  errorBody(API_ERROR_CODES.unprocessable, "unprocessable", message)

/** One envelope body per stable error code (status comes from the contract map). */
const ERROR_BODY_BY_CODE: Readonly<Record<ApiErrorCode, () => ApiErrorBody>> = {
  [API_ERROR_CODES.badRequest]: () => badRequestBody("mock toggle"),
  [API_ERROR_CODES.forbidden]: () => errorBody(API_ERROR_CODES.forbidden, "forbidden"),
  [API_ERROR_CODES.notFound]: () => errorBody(API_ERROR_CODES.notFound, "not found"),
  [API_ERROR_CODES.conflict]: () => conflictBody(),
  [API_ERROR_CODES.unprocessable]: () => unprocessableBody("mock toggle"),
  [API_ERROR_CODES.internal]: () => internalBody(),
}

export const toggleErrorBody = (code: ApiErrorCode): ApiErrorBody => ERROR_BODY_BY_CODE[code]()

/** The contract's code→status pairing, for the mock toggle response. */
export const toggleErrorStatus = (code: ApiErrorCode): number => API_ERROR_STATUS_BY_CODE[code]

/** Wire payloads: every route below returns one of these encoders, so the
 *  contract test can decode exactly what the server sends. */
export const wireRun = (run: RunDto) => encodeRun(run)
export const wireRuns = (runs: ReadonlyArray<RunDto>) => encodeRuns(runs)
export const wireHealth = () => encodeHealth(MOCK_HEALTH)
export const wireIdentity = () => encodeIdentity(MOCK_IDENTITY)
export const wireError = (body: ApiErrorBody) => encodeError(body)

export type BuildStepInput = {
  readonly runId: StepDto["runId"]
  readonly nodeId: string
  readonly state?: StepDto["state"]
  readonly attempt?: number
  readonly cycle?: number
  readonly createdAt?: DateTime.Utc
  readonly updatedAt?: DateTime.Utc
}

/** Contract-typed step row; `nodeExecutionId` is unique per materialised step. */
export const buildStepDto = ({
  runId,
  nodeId,
  state = "pending",
  attempt = 1,
  cycle = 1,
  createdAt = DateTime.makeUnsafe(new Date()),
  updatedAt = createdAt,
}: BuildStepInput): StepDto => ({
  id: decodeStepId(crypto.randomUUID()),
  runId,
  nodeExecutionId: `${nodeId}:${crypto.randomUUID()}`,
  nodeId,
  state,
  attempt,
  cycle,
  availableAt: createdAt,
  createdAt,
  updatedAt,
})

export const wireSteps = (steps: ReadonlyArray<StepDto>) => encodeSteps(steps)

export type BuildEventInput = {
  readonly runId: RunEventDto["runId"]
  readonly sequence: number
  readonly type: RunEventDto["type"]
  readonly payload: Record<string, unknown>
  readonly occurredAt?: DateTime.Utc
  readonly nodeExecutionId?: string | null | undefined
}

export const buildEventDto = ({
  runId,
  sequence,
  type,
  payload,
  occurredAt = DateTime.makeUnsafe(new Date()),
  nodeExecutionId,
}: BuildEventInput): RunEventDto => ({
  eventId: `ev-${String(sequence).padStart(4, "0")}-${crypto.randomUUID()}`,
  runId,
  sequence,
  type,
  payload,
  occurredAt,
  ...(nodeExecutionId === undefined || nodeExecutionId === null ? {} : { nodeExecutionId }),
})

export const wireEvents = (events: ReadonlyArray<RunEventDto>) => encodeEvents(events)

export type BuildArtifactInput = {
  readonly runId: ArtifactDto["runId"]
  readonly nodeExecutionId?: string | null | undefined
  readonly kind: ArtifactKind
  readonly mediaType?: string | null | undefined
  readonly byteSize: number
  readonly sha256?: string
  readonly attempt?: number
  readonly createdAt?: DateTime.Utc
}

export const buildArtifactDto = ({
  runId,
  nodeExecutionId,
  kind,
  mediaType,
  byteSize,
  sha256 = Array.from(
    { length: 64 },
    () => "0123456789abcdef"[Math.floor(Math.random() * 16)],
  ).join(""),
  attempt = 1,
  createdAt = DateTime.makeUnsafe(new Date()),
}: BuildArtifactInput): ArtifactDto => ({
  id: decodeArtifactId(crypto.randomUUID()),
  runId,
  nodeExecutionId: nodeExecutionId ?? null,
  kind,
  mediaType: mediaType ?? null,
  byteSize,
  sha256,
  attempt,
  createdAt,
})

export const wireArtifacts = (artifacts: ReadonlyArray<ArtifactDto>) => encodeArtifacts(artifacts)
