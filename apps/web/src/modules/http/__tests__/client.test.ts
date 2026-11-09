import { RunIdSchema } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  fetchArtifactContent,
  fetchHealth,
  fetchRunArtifacts,
  fetchRunEvents,
  fetchRunSteps,
  fetchRuns,
  HttpError,
  pauseRun,
  resumeRun,
} from "@/modules/http"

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
      message: "The request failed.",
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

describe("steps and controls", () => {
  const wireStep = () => ({
    id: "00000000-0000-4000-8000-000000000001",
    runId: RUN_ID,
    nodeExecutionId: "plan:1",
    nodeId: "plan",
    state: "done",
    attempt: 1,
    cycle: 1,
    availableAt: "2026-11-09T10:00:00.000Z",
    createdAt: "2026-11-09T10:00:00.000Z",
    updatedAt: "2026-11-09T10:00:30.000Z",
  })

  it("fetches and decodes ordered steps", async () => {
    mockFetch().mockResolvedValue(jsonResponse([wireStep()]))

    const steps = await fetchRunSteps(RUN_ID)

    expect(fetchMock).toHaveBeenCalledWith(`/api/runs/${RUN_ID}/steps`, expect.anything())
    expect(steps.map((step) => step.state)).toStrictEqual(["done"])
  })

  it("posts pause and resume and decodes the authoritative run", async () => {
    mockFetch()
      .mockResolvedValueOnce(jsonResponse(wireRun({ status: "paused" })))
      .mockResolvedValueOnce(jsonResponse(wireRun({ status: "waiting" })))

    await expect(pauseRun(RUN_ID)).resolves.toMatchObject({ status: "paused" })
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/runs/${RUN_ID}/pause`,
      expect.objectContaining({ method: "POST" }),
    )

    await expect(resumeRun(RUN_ID)).resolves.toMatchObject({ status: "waiting" })
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/runs/${RUN_ID}/resume`,
      expect.objectContaining({ method: "POST" }),
    )
  })
})

describe("events and artifacts", () => {
  const wireEvent = {
    eventId: "ev-0-12345678",
    runId: RUN_ID,
    sequence: 0,
    type: "created",
    payload: { status: "waiting" },
    occurredAt: "2026-11-09T10:00:00.000Z",
  }

  it("pages events with the after cursor and limit", async () => {
    mockFetch().mockResolvedValue(jsonResponse([wireEvent]))

    const events = await fetchRunEvents(RUN_ID, { after: 4, limit: 200 })

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/runs/${RUN_ID}/events?after=4&limit=200`,
      expect.anything(),
    )
    expect(events[0]?.sequence).toBe(0)
  })

  it("decodes artifact metadata", async () => {
    mockFetch().mockResolvedValue(
      jsonResponse([
        {
          id: "00000000-0000-4000-8000-000000000010",
          runId: RUN_ID,
          nodeExecutionId: "plan:1",
          kind: "diff",
          mediaType: "text/x-diff",
          byteSize: 12,
          sha256: "a".repeat(64),
          attempt: 1,
          createdAt: "2026-11-09T10:00:00.000Z",
        },
      ]),
    )

    const artifacts = await fetchRunArtifacts(RUN_ID)

    expect(artifacts[0]?.kind).toBe("diff")
  })

  it("returns raw artifact text and decodes the mock's quoted JSON string", async () => {
    mockFetch().mockResolvedValue(
      new Response(JSON.stringify('{"verdict":"pass"}'), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-worca-sha256": "abc",
          "x-worca-mock-encoded": "1",
        },
      }),
    )

    const content = await fetchArtifactContent(RUN_ID, "00000000-0000-4000-8000-000000000011")

    expect(content.text).toBe('{"verdict":"pass"}')
    expect(content.sha256).toBe("abc")
  })
})

describe("artifact content raw form", () => {
  it("keeps a real body that starts with a quote byte-for-byte", async () => {
    mockFetch().mockResolvedValue(
      new Response('"quoted raw"', { status: 200, headers: { "content-type": "text/plain" } }),
    )

    const content = await fetchArtifactContent(RUN_ID, "00000000-0000-4000-8000-000000000011")

    expect(content.text).toBe('"quoted raw"')
  })
})
