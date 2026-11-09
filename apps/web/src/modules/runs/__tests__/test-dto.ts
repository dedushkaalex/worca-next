import { RunIdSchema } from "@worca-next/contracts"
import type { RunDto } from "@worca-next/contracts"
import { DateTime, Schema } from "effect"

const decodeRunId = Schema.decodeSync(RunIdSchema)

export const makeRunDto = (id: string, overrides: Partial<Omit<RunDto, "id">> = {}): RunDto => ({
  id: decodeRunId(`run-${id.padStart(4, "0")}`),
  prompt: `Run ${id}`,
  status: "waiting",
  createdAt: DateTime.makeUnsafe("2026-11-08T09:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-11-08T10:00:00.000Z"),
  ...overrides,
})
