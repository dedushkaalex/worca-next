import type { APIRequestContext, APIResponse } from "@playwright/test"
import { MOCK_API_BASE_URL, MOCK_CONTROL_RESET, MOCK_CONTROL_TOGGLES } from "../mock/constants"

/** Wire shape of the run endpoints (ISO strings, as the browser receives it). */
export type WireRun = {
  readonly id: string
  readonly prompt: string
  readonly status: string
  readonly createdAt: string
  readonly updatedAt: string
}

export const IS_REAL_API = process.env["E2E_TARGET"] === "real"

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
  toggles: { readonly runsDelayMs?: number; readonly runsErrorStatus?: number | null },
): Promise<void> => {
  const response = await request.post(MOCK_CONTROL_TOGGLES, { data: toggles })

  if (!response.ok()) {
    throw new Error(`mock toggles failed: ${response.status()}`)
  }
}

export const createRun = async (request: APIRequestContext, prompt: string): Promise<WireRun> => {
  const response = await request.post(`${MOCK_API_BASE_URL}/runs`, { data: { prompt } })

  if (!response.ok()) {
    throw new Error(`create run failed: ${response.status()}`)
  }

  return readWireRun(response)
}

export const getRun = async (request: APIRequestContext, id: string): Promise<WireRun> => {
  const response = await request.get(`${MOCK_API_BASE_URL}/runs/${id}`)

  if (!response.ok()) {
    throw new Error(`get run failed: ${response.status()}`)
  }

  return readWireRun(response)
}
