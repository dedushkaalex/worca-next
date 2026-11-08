import { RunIdSchema } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchHealth, fetchRuns, HttpError } from "@/modules/http"

const RUN_ID = Schema.decodeSync(RunIdSchema)("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10")

const wireRun = (overrides: Record<string, unknown> = {}) => ({
  id: RUN_ID,
  prompt: "Fix the flaky test",
  status: "working",
  createdAt: "2026-11-08T10:00:00.000Z",
  updatedAt: "2026-11-08T10:05:00.000Z",
  ...overrides,
})

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })

const fetchMock = vi.fn()

const mockFetch = (): typeof fetchMock => {
  vi.stubGlobal("fetch", fetchMock)

  return fetchMock
}

afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

describe("fetchRuns", () => {
  it("requests /runs and decodes the contract DTOs", async () => {
    mockFetch().mockResolvedValue(jsonResponse([wireRun()]))

    const runs = await fetchRuns()

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs",
      expect.objectContaining({ headers: { accept: "application/json" } }),
    )
    expect(runs.map((run) => run.id)).toStrictEqual([RUN_ID])
    expect(runs.map((run) => run.prompt)).toStrictEqual(["Fix the flaky test"])
    expect(runs.map((run) => DateTime.formatIso(run.createdAt))).toStrictEqual([
      "2026-11-08T10:00:00.000Z",
    ])
  })

  it("passes an abort signal through to fetch", async () => {
    const controller = new AbortController()
    mockFetch().mockResolvedValue(jsonResponse([]))

    await fetchRuns({ signal: controller.signal })

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs",
      expect.objectContaining({ signal: controller.signal }),
    )
  })

  it("rejects a payload that does not match the contract", async () => {
    mockFetch().mockResolvedValue(jsonResponse([{ prompt: "missing everything else" }]))

    await expect(fetchRuns()).rejects.toBeInstanceOf(Schema.SchemaError)
  })

  it("maps a non-2xx response to HttpError with the contract envelope", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse({ error: "internal error", message: "internal error", code: "INTERNAL" }, 500),
    )

    const failure = fetchRuns()

    await expect(failure).rejects.toBeInstanceOf(HttpError)
    await expect(failure).rejects.toMatchObject({
      status: 500,
      code: "INTERNAL",
      detail: "internal error",
    })
  })

  it("falls back to a readable message when the error body is not an envelope", async () => {
    mockFetch().mockResolvedValue(jsonResponse({ nope: true }, 502))

    const failure = fetchRuns()

    await expect(failure).rejects.toMatchObject({
      status: 502,
      message: "Request to /runs failed with HTTP 502",
      code: undefined,
    })
  })

  it("maps an unparsable body to HttpError with the response status", async () => {
    mockFetch().mockResolvedValue(new Response("{not json", { status: 200 }))

    const failure = fetchRuns()

    await expect(failure).rejects.toBeInstanceOf(HttpError)
    await expect(failure).rejects.toMatchObject({ status: 200 })
  })

  it("maps a network failure to HttpError with status 0", async () => {
    mockFetch().mockRejectedValue(new TypeError("Failed to fetch"))

    const failure = fetchRuns()

    await expect(failure).rejects.toBeInstanceOf(HttpError)
    await expect(failure).rejects.toMatchObject({ status: 0 })
  })

  it("lets an abort rejection through unchanged", async () => {
    mockFetch().mockRejectedValue(new DOMException("Aborted", "AbortError"))

    await expect(fetchRuns()).rejects.toBeInstanceOf(DOMException)
  })
})

describe("fetchHealth", () => {
  it("decodes the health probe", async () => {
    mockFetch().mockResolvedValue(jsonResponse({ ok: true, service: "worca-next" }))

    await expect(fetchHealth()).resolves.toStrictEqual({ ok: true, service: "worca-next" })
    expect(fetchMock).toHaveBeenCalledWith("/api/health", expect.anything())
  })
})
