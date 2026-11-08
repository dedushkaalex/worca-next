import { RunIdSchema } from "@worca-next/contracts"
import type { RunDto } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { toRun, toRunStatus } from "../to-run"

const dto: RunDto = {
  id: Schema.decodeSync(RunIdSchema)("3f0a6a52-6b0e-4d38-9f4f-1e7f3f2c9a10"),
  prompt: "Fix the flaky test",
  status: "needs-you",
  createdAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-11-08T10:05:00.000Z"),
}

describe("toRun", () => {
  it("maps the wire DTO to the client model", () => {
    const run = toRun(dto)

    expect(run).toStrictEqual({
      id: dto.id,
      title: "Fix the flaky test",
      status: "needs-you",
      createdAt: new Date("2026-11-08T10:00:00.000Z"),
      updatedAt: new Date("2026-11-08T10:05:00.000Z"),
    })
  })

  it("keeps every server status expressible on the client", () => {
    expect(toRunStatus("waiting")).toBe("waiting")
    expect(toRunStatus("done")).toBe("done")
    expect(toRunStatus("cancelled")).toBe("cancelled")
  })
})
