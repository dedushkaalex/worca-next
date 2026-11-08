import { expect, test } from "@playwright/test"
import {
  E2E_API_BASE_URL,
  MOCK_CONTROL_RESET,
  MOCK_CONTROL_TOGGLES,
  MOCK_INSTANCE_ID,
  MOCK_SERVICE,
  MOCK_VERSION,
} from "../network"
import { IS_REAL_API, resetMock, setMockToggles } from "./helpers"

/** The HTTP surface of the mock server (also the contract the real backend
 *  implements): health, identity, runs list/get/create and the error classes.
 *  Mock-only controls are exercised separately and skipped in real mode. */
test.beforeEach(async ({ request }) => {
  await resetMock(request)
})

test("health and identity probes answer with the contract shape", async ({ request }) => {
  const health = await request.get(`${E2E_API_BASE_URL}/health`)
  expect(health.status()).toBe(200)
  expect(await health.json()).toMatchObject({ ok: true })

  const identity = await request.get(`${E2E_API_BASE_URL}/identity`)
  expect(identity.status()).toBe(200)

  const body: unknown = await identity.json()

  expect(body).toEqual(
    expect.objectContaining({
      service: expect.any(String),
      version: expect.any(String),
      instanceId: expect.stringMatching(/^[A-Za-z0-9._:-]{8,128}$/u),
    }),
  )

  if (!IS_REAL_API) {
    expect(body).toMatchObject({
      service: MOCK_SERVICE,
      version: MOCK_VERSION,
      instanceId: MOCK_INSTANCE_ID,
    })
  }
})

test("unknown run answers 404 with the error envelope", async ({ request }) => {
  const response = await request.get(
    `${E2E_API_BASE_URL}/runs/00000000-0000-4000-8000-000000000000`,
  )

  expect(response.status()).toBe(404)
  expect(await response.json()).toMatchObject({ error: "not found", code: "NOT_FOUND" })
})

test("creating a conflicting run answers 409 with the error envelope", async ({ request }) => {
  test.skip(IS_REAL_API, "conflict is a mock-only scenario")

  const response = await request.post(`${E2E_API_BASE_URL}/runs`, { data: { prompt: "conflict" } })

  expect(response.status()).toBe(409)
  expect(await response.json()).toMatchObject({ error: "conflict", code: "CONFLICT" })
})

test("creating a run without a prompt answers 400", async ({ request }) => {
  test.skip(IS_REAL_API, "the real backend owns its decode-failure body")

  const response = await request.post(`${E2E_API_BASE_URL}/runs`, { data: {} })

  expect(response.status()).toBe(400)
  expect(await response.json()).toMatchObject({ error: "invalid request", code: "BAD_REQUEST" })
})

test("the error toggle drives the error state and reset restores it", async ({ request }) => {
  test.skip(IS_REAL_API, "control surface is mock-only")

  await setMockToggles(request, { runsErrorCode: "INTERNAL" })

  const failing = await request.get(`${E2E_API_BASE_URL}/runs`)
  expect(failing.status()).toBe(500)
  expect(await failing.json()).toMatchObject({ error: "internal error", code: "INTERNAL" })

  await request.post(MOCK_CONTROL_RESET)
  const clean = await request.get(`${E2E_API_BASE_URL}/runs`)
  expect(clean.status()).toBe(200)
  expect(await clean.json()).toStrictEqual([])
})

test("an unusable toggle payload answers 400 instead of a silent success", async ({ request }) => {
  test.skip(IS_REAL_API, "control surface is mock-only")

  const response = await request.post(MOCK_CONTROL_TOGGLES, { data: { bogus: true } })

  expect(response.status()).toBe(400)
  expect(await response.json()).toMatchObject({ error: "invalid request", code: "BAD_REQUEST" })
})

test("cancel/events endpoints are explicit gaps (not implemented yet)", async ({ request }) => {
  test.skip(IS_REAL_API, "documents the mock surface only")

  const response = await request.post(
    `${E2E_API_BASE_URL}/runs/00000000-0000-4000-8000-000000000000/cancel`,
  )

  expect(response.status()).toBe(404)
})
