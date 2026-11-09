import { RunIdSchema, RunStatusSchema } from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Schema } from "effect"
import { newRun } from "../policy.ts"

const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)

describe("newRun", () => {
  it("creates a waiting run whose updatedAt starts at createdAt", () => {
    const now = at("2026-11-08T00:00:00.000Z")
    const run = newRun("Add /search", { now })

    assert.strictEqual(run.status, "waiting")
    assert.strictEqual(run.prompt, "Add /search")
    assert.strictEqual(DateTime.toEpochMillis(run.createdAt), DateTime.toEpochMillis(now))
    assert.strictEqual(DateTime.toEpochMillis(run.updatedAt), DateTime.toEpochMillis(now))
    assert.isUndefined(run.startedAt)
    assert.isUndefined(run.finishedAt)
  })

  it("takes an injected id", () => {
    const id = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000001")
    const run = newRun("Do work", { id })

    assert.strictEqual(run.id, id)
  })

  it("accepts every lifecycle status and rejects the retired ones", () => {
    for (const status of [
      "waiting",
      "starting",
      "working",
      "needs-you",
      "paused",
      "interrupted",
      "done",
      "failed",
      "cancelled",
    ]) {
      assert.isTrue(Schema.is(RunStatusSchema)(status))
    }

    assert.isFalse(Schema.is(RunStatusSchema)("queued"))
    assert.isFalse(Schema.is(RunStatusSchema)("running"))
  })
})
