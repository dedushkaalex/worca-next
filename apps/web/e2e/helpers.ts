import type { APIRequestContext, APIResponse } from "@playwright/test"
import type { RunDto } from "@worca-next/contracts"
import type { MockToggles } from "../mock/toggles"
import {
  E2E_API_BASE_URL,
  IS_REAL_API,
  MOCK_CONTROL_RESET,
  MOCK_CONTROL_SEED,
  MOCK_CONTROL_TOGGLES,
} from "../network"

/** Wire shape of the run endpoints: the contract keys, with the date-time
 *  fields in their JSON (ISO string) representation. Deriving the keys from
 *  `RunDto` makes a contract rename a type error here. */
export type WireRun = {
  readonly [
    K in Exclude<keyof RunDto, "createdAt" | "updatedAt" | "startedAt" | "finishedAt">
  ]: RunDto[K]
} & {
  readonly createdAt: string
  readonly updatedAt: string
}

/** Default (and CI) mode is the mock API, where every scenario runs. In the
 *  opt-in `E2E_TARGET=real` mode the mock-only scenarios (toggles, conflict
 *  body, lifecycle-to-done) skip themselves with a reason instead of silently
 *  passing; contract-backed scenarios keep their selectors unchanged. */
export { IS_REAL_API }

type RunIdentity = Pick<WireRun, "id" | "prompt" | "status">

const isRunIdentity = (value: unknown): value is RunIdentity => {
  if (typeof value !== "object" || value === null) {
    return false
  }

  return (
    "id" in value &&
    typeof value.id === "string" &&
    "prompt" in value &&
    typeof value.prompt === "string" &&
    "status" in value &&
    typeof value.status === "string"
  )
}

const isWireRun = (value: unknown): value is WireRun => {
  if (!isRunIdentity(value)) {
    return false
  }

  return (
    "createdAt" in value &&
    typeof value.createdAt === "string" &&
    "updatedAt" in value &&
    typeof value.updatedAt === "string"
  )
}

const readWireRun = async (response: APIResponse): Promise<WireRun> => {
  const payload: unknown = await response.json()

  if (!isWireRun(payload)) {
    throw new Error("response is not a run payload")
  }

  return payload
}

export const resetMock = async (request: APIRequestContext): Promise<void> => {
  if (IS_REAL_API) {
    return
  }

  const response = await request.post(MOCK_CONTROL_RESET)

  if (!response.ok()) {
    throw new Error(`mock reset failed: ${response.status()}`)
  }
}

export const setMockToggles = async (
  request: APIRequestContext,
  toggles: Partial<MockToggles>,
): Promise<void> => {
  if (IS_REAL_API) {
    return
  }

  const response = await request.post(MOCK_CONTROL_TOGGLES, { data: toggles })

  if (!response.ok()) {
    throw new Error(`mock toggles failed: ${response.status()}`)
  }
}

export const createRun = async (request: APIRequestContext, prompt: string): Promise<WireRun> => {
  const response = await request.post(`${E2E_API_BASE_URL}/runs`, { data: { prompt, mock: true } })

  if (!response.ok()) {
    throw new Error(`create run failed: ${response.status()}`)
  }

  return readWireRun(response)
}

export const getRun = async (request: APIRequestContext, id: string): Promise<WireRun> => {
  const response = await request.get(`${E2E_API_BASE_URL}/runs/${id}`)

  if (!response.ok()) {
    throw new Error(`get run failed: ${response.status()}`)
  }

  return readWireRun(response)
}

/** Lists runs through the same endpoint the UI uses. */
export const getRuns = async (request: APIRequestContext): Promise<ReadonlyArray<WireRun>> => {
  const response = await request.get(`${E2E_API_BASE_URL}/runs`)

  if (!response.ok()) {
    throw new Error(`get runs failed: ${response.status()}`)
  }

  const payload: unknown = await response.json()

  if (!Array.isArray(payload) || !payload.every((item) => isWireRun(item))) {
    throw new Error("response is not a runs payload")
  }

  return payload
}

export type SeedRunInput = {
  readonly prompt: string
  readonly status: RunDto["status"]
  readonly createdAt?: string
  readonly startedAt?: string
  readonly finishedAt?: string
  readonly workflow?: boolean | undefined
}

/** Seeds runs through the mock-only control endpoint (statuses + timestamps
 *  for sections, sorting and the cap) and returns the seeded wire runs. */
export const seedRuns = async (
  request: APIRequestContext,
  runs: ReadonlyArray<SeedRunInput>,
): Promise<ReadonlyArray<WireRun>> => {
  if (IS_REAL_API) {
    return []
  }

  const response = await request.post(MOCK_CONTROL_SEED, { data: { runs } })

  if (!response.ok()) {
    throw new Error(`seed runs failed: ${response.status()}`)
  }

  const payload: unknown = await response.json()

  if (!Array.isArray(payload)) {
    throw new TypeError("seed runs: response was not an array")
  }

  const seededRuns: WireRun[] = []

  for (const [index, item] of payload.entries()) {
    if (!isWireRun(item)) {
      throw new TypeError(`seed runs: response entry ${index} is not a run`)
    }

    seededRuns.push(item)
  }

  return seededRuns
}
