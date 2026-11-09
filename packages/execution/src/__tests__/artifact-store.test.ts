/* eslint-disable max-nested-callbacks, unicorn/max-nested-calls -- vitest it/expect around Effect.runPromise fixtures. */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RunIdSchema } from "@worca-next/contracts"
import { Schema, Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { ArtifactStore } from "../artifact-store.ts"
import { boundedLogBytes } from "../workflow/agent-session.ts"
import { worktreeDiff } from "../workflow/diff.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("11111111-1111-4111-8111-111111111111")
const root = mkdtempSync(join(tmpdir(), "worca-store-test-"))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const withStore = <A, E>(effect: Effect.Effect<A, E, ArtifactStore>) =>
  Effect.runPromise(effect.pipe(Effect.provide(ArtifactStore.layer({ root }))))

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "utf8"))

describe("ArtifactStore (local FS)", () => {
  it("writes atomically with digest/size and reads the bytes back", () =>
    withStore(
      Effect.gen(function* () {
        const service = yield* ArtifactStore
        const stored = yield* service.write({
          runId: RUN_ID,
          nodeExecutionId: "n_planner@0",
          attempt: 0,
          kind: "output",
          filename: "plan.md",
          mediaType: "text/markdown",
          bytes: bytesOf("# plan"),
        })

        expect(stored.storageRef).toBe(`runs/${RUN_ID}/nodes/n_planner@0/0/plan.md`)
        expect(stored.byteSize).toBe(6)
        expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/u)
        expect((yield* service.read(stored.storageRef)).byteLength).toBe(6)
        expect((yield* service.stat(stored.storageRef)).byteSize).toBe(6)
        expect(readFileSync(join(root, stored.storageRef)).toString("utf8")).toBe("# plan")

        // Atomic write leaves no temp files behind.
        expect(readdirSync(join(root, `runs/${RUN_ID}/nodes/n_planner@0/0`))).toStrictEqual([
          "plan.md",
        ])

        yield* service.delete(stored.storageRef)

        const missing = yield* service.read(stored.storageRef).pipe(Effect.flip)

        expect(missing.reason).toBe("not-found")
      }),
    ))

  it("refuses traversal and absolute storage refs", () =>
    withStore(
      Effect.gen(function* () {
        const service = yield* ArtifactStore
        const traversal = yield* service.read("runs/../../etc/passwd").pipe(Effect.flip)
        const absolute = yield* service.read("/etc/passwd").pipe(Effect.flip)
        const outside = yield* service.read("other/run/file").pipe(Effect.flip)

        expect(traversal.reason).toBe("invalid-ref")
        expect(absolute.reason).toBe("invalid-ref")
        expect(outside.reason).toBe("invalid-ref")
      }),
    ))

  it("refuses traversal in the write segments", () =>
    withStore(
      Effect.gen(function* () {
        const service = yield* ArtifactStore
        const badKind = yield* service
          .write({
            runId: RUN_ID,
            nodeExecutionId: null,
            attempt: 0,
            kind: "../escape",
            bytes: bytesOf("x"),
          })
          .pipe(Effect.flip)

        expect(badKind.reason).toBe("invalid-ref")
      }),
    ))

  it("bounds the executor stdout transcript at 2 MiB with a marker", () => {
    const huge = Array.from({ length: 20_000 }, (_, index) => `line ${index} ${"x".repeat(200)}`)
    const bounded = boundedLogBytes(huge)

    expect(bounded.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024)
    expect(Buffer.from(bounded).toString("utf8")).toContain(
      "[worca: stdout.log truncated at 2 MiB]",
    )
  })
})

describe("ArtifactStore (memory)", () => {
  it("uses the same relative ref layout and not-found contract", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* ArtifactStore
        const stored = yield* service.write({
          runId: RUN_ID,
          nodeExecutionId: null,
          attempt: 0,
          kind: "task",
          filename: "task",
          mediaType: "text/markdown",
          bytes: bytesOf("task"),
        })

        expect(stored.storageRef).toBe(`runs/${RUN_ID}/task.md`)
        expect((yield* service.read(stored.storageRef)).byteLength).toBe(4)

        const missing = yield* service.read("runs/missing").pipe(Effect.flip)

        expect(missing.reason).toBe("not-found")
      }).pipe(Effect.provide(ArtifactStore.layerMemory)),
    ))

  it("copies bytes on write and read (no shared mutable buffers)", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* ArtifactStore
        const input = bytesOf("immutable")
        const stored = yield* service.write({
          runId: RUN_ID,
          nodeExecutionId: null,
          attempt: 0,
          kind: "task",
          filename: "task",
          mediaType: "text/markdown",
          bytes: input,
        })

        input[0] = 0x58

        const first = yield* service.read(stored.storageRef)

        expect(Buffer.from(first).toString("utf8")).toBe("immutable")

        first[0] = 0x59

        const second = yield* service.read(stored.storageRef)

        expect(Buffer.from(second).toString("utf8")).toBe("immutable")
      }).pipe(Effect.provide(ArtifactStore.layerMemory)),
    ))
})

describe("worktree diff (T5.6)", () => {
  it("returns a patch for a git worktree with baseRef and nothing otherwise", async () => {
    const repo = mkdtempSync(join(tmpdir(), "worca-diff-test-"))

    try {
      execFileSync("git", ["init", "-q"], { cwd: repo })
      execFileSync("git", ["-C", repo, "config", "user.email", "t@example.com"])
      execFileSync("git", ["-C", repo, "config", "user.name", "t"])
      writeFileSync(join(repo, "change.txt"), "before\n")
      execFileSync("git", ["-C", repo, "add", "."])
      execFileSync("git", ["-C", repo, "commit", "-q", "-m", "base"])
      const baseRef = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"]).toString().trim()

      writeFileSync(
        join(repo, ".worca-run.json"),
        JSON.stringify({ runId: RUN_ID, mode: "git", baseRef }),
      )
      writeFileSync(join(repo, "change.txt"), "after\n")

      writeFileSync(join(repo, "new-file.txt"), "created by the agent\n")

      const patch = await worktreeDiff(repo)

      expect(patch).toContain("change.txt")
      expect(patch).toContain("+after")
      expect(patch).toContain("new-file.txt")

      writeFileSync(join(repo, ".worca-run.json"), JSON.stringify({ runId: RUN_ID, mode: "copy" }))

      expect(await worktreeDiff(repo)).toBeUndefined()
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})
