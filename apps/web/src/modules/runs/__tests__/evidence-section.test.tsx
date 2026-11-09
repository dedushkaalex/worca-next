import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DateTime, Schema } from "effect"
import { ArtifactDtoSchema } from "@worca-next/contracts"
import type { ArtifactDto } from "@worca-next/contracts"
import { HttpError } from "@/modules/http"
import { RunEvidenceSections } from "../containers/RunEvidenceSections"

const fetchRunArtifacts = vi.hoisted(() => vi.fn())
const fetchArtifactContent = vi.hoisted(() => vi.fn())

vi.mock("@/modules/http", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return { ...actual, fetchRunArtifacts, fetchArtifactContent }
})

const decodeArtifact = Schema.decodeUnknownSync(ArtifactDtoSchema)

const makeArtifact = ({
  id,
  kind,
  mediaType,
  byteSize = 20,
}: {
  readonly id: string
  readonly kind: ArtifactDto["kind"]
  readonly mediaType: string
  readonly byteSize?: number
}): ArtifactDto =>
  decodeArtifact({
    id,
    runId: "00000000-0000-4000-8000-000000000001",
    nodeExecutionId: "plan:1",
    kind,
    mediaType,
    byteSize,
    sha256: "a".repeat(64),
    attempt: 1,
    createdAt: DateTime.makeUnsafe("2026-11-09T11:59:00.000Z"),
  })

const FLAT = "00000000-0000-4000-8000-000000000010"
const VERDICT = "00000000-0000-4000-8000-000000000011"
const DIFF = "00000000-0000-4000-8000-000000000012"
const BINARY = "00000000-0000-4000-8000-000000000013"

const ARTIFACTS = [
  makeArtifact({ id: FLAT, kind: "output", mediaType: "text/plain" }),
  makeArtifact({ id: VERDICT, kind: "verdict", mediaType: "application/json" }),
  makeArtifact({ id: DIFF, kind: "diff", mediaType: "text/x-diff" }),
  makeArtifact({
    id: BINARY,
    kind: "output",
    mediaType: "application/octet-stream",
    byteSize: 2_621_440,
  }),
]

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  fetchRunArtifacts.mockReset()
  fetchArtifactContent.mockReset()
  fetchArtifactContent.mockImplementation((_runId: string, artifactId: string) => {
    if (artifactId === VERDICT) {
      return Promise.resolve({
        text: '{"verdict":"pass","score":92}',
        contentType: "application/json",
        sha256: "a".repeat(64),
      })
    }

    if (artifactId === DIFF) {
      return Promise.resolve({
        text: "diff --git a/app.ts b/app.ts\n-old\n+new\n",
        contentType: "text/x-diff",
        sha256: "a".repeat(64),
      })
    }

    return Promise.resolve({
      text: "Build completed.\n",
      contentType: "text/plain",
      sha256: "a".repeat(64),
    })
  })
})

afterEach(() => {
  cleanup()
})

describe("RunEvidenceSections", () => {
  it("groups artifacts, renders safe content and the diff", async () => {
    fetchRunArtifacts.mockResolvedValue(ARTIFACTS)

    render(<RunEvidenceSections runId="run-1" active />)

    expect(await screen.findByRole("heading", { level: 2, name: "Artifacts" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 3, name: "plan:1" })).toBeInTheDocument()
    expect(await screen.findByLabelText("output content")).toHaveTextContent("Build completed.")

    fireEvent.click(screen.getByRole("button", { name: /verdict · attempt 1/u }))
    await flush()
    expect(await screen.findByLabelText("verdict JSON")).toHaveTextContent('"verdict": "pass"')

    fireEvent.click(screen.getByRole("button", { name: /diff · attempt 1/u }))
    await flush()
    expect((await screen.findAllByLabelText("Diff"))[0]).toHaveTextContent("+new")

    expect(screen.getByRole("heading", { level: 2, name: "Changes" })).toBeInTheDocument()
    expect(screen.getAllByLabelText("Diff").length).toBeGreaterThanOrEqual(1)
  })

  it("offers a download for a binary/oversize artifact", async () => {
    fetchRunArtifacts.mockResolvedValue([
      makeArtifact({
        id: BINARY,
        kind: "output",
        mediaType: "application/octet-stream",
        byteSize: 2_621_440,
      }),
    ])

    render(<RunEvidenceSections runId="run-1" active />)

    expect(await screen.findByText(/larger than 2 MiB/u)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Download output/u })).toHaveAttribute("download")
    expect(fetchArtifactContent).not.toHaveBeenCalledWith("run-1", BINARY, expect.anything())
  })

  it("shows the artifacts load error with retry", async () => {
    fetchRunArtifacts
      .mockRejectedValueOnce(new HttpError(500, "internal error", { code: "INTERNAL" }))
      .mockResolvedValueOnce(ARTIFACTS)

    render(<RunEvidenceSections runId="run-1" active />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load artifacts.")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()

    expect(await screen.findByRole("heading", { level: 2, name: "Artifacts" })).toBeInTheDocument()
  })
})
