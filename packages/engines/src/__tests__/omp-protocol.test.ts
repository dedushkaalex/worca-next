import { EngineEventSchema } from "@worca-next/contracts"
import { assert } from "@effect/vitest"
import { Schema } from "effect"
import { readFileSync } from "node:fs"
import { describe, it } from "vitest"
import { OmpFrameDecoder, OMP_MAX_FRAME_BYTES } from "../omp-frame.ts"
import { initialState, translateFrame, type OmpTranslationState } from "../omp-translate.ts"

const fixtureLines = (): readonly string[] =>
  readFileSync(new URL("./fixtures/omp-rpc-success.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.length > 0)

const foldFixture = (): readonly string[] => {
  const decoder = new OmpFrameDecoder()
  let state: OmpTranslationState = initialState
  const types: string[] = []

  for (const line of fixtureLines()) {
    const translated = translateFrame(decoder.push(line), state)

    state = translated.state
    types.push(...translated.events.map((event) => event["_tag"]))
  }

  return types
}

describe("OMP RPC frame decoder", () => {
  it("parses v1 frames unchanged", () => {
    const decoder = new OmpFrameDecoder()

    assert.deepStrictEqual(decoder.push('{"type":"ready","protocolVersion":1}'), {
      type: "ready",
      protocolVersion: 1,
    })
  })

  it("reassembles a v2 chunked logical frame", () => {
    const padding = "x".repeat(2 * 1024 * 1024)
    const logical = JSON.stringify({ type: "prompt_result", status: "completed", padding })
    const bytes = Buffer.from(logical, "utf8")
    const chunkSize = 250 * 1024
    const count = Math.ceil(bytes.byteLength / chunkSize)
    const decoder = new OmpFrameDecoder()
    let frame: Record<string, unknown> | undefined

    for (let index = 0; index < count; index += 1) {
      const data = bytes.subarray(index * chunkSize, (index + 1) * chunkSize).toString("base64")

      frame = decoder.push(
        JSON.stringify({
          type: "rpc_chunk",
          chunkId: "chunk-1",
          index,
          count,
          byteLength: bytes.byteLength,
          data,
        }),
      )

      if (index < count - 1) {
        assert.deepStrictEqual(frame, { type: "rpc_chunk" })
      }
    }

    assert.strictEqual(frame?.["type"], "prompt_result")
    assert.strictEqual(frame?.["status"], "completed")
  })

  it("rejects an oversized frame and a bad chunk sequence", () => {
    const decoder = new OmpFrameDecoder()

    assert.throws(() => {
      decoder.push("x".repeat(OMP_MAX_FRAME_BYTES + 10))
    })
    assert.throws(() => {
      decoder.push(
        '{"type":"rpc_chunk","chunkId":"c","index":1,"count":2,"byteLength":2097153,"data":"YQ=="}',
      )
    })
  })

  it("maps the recorded transcript to the engine vocabulary", () => {
    assert.deepStrictEqual(foldFixture(), ["status", "status", "progress", "done"])
  })

  it("maps only contract-valid events", () => {
    const decoder = new OmpFrameDecoder()
    let state: OmpTranslationState = initialState

    for (const line of fixtureLines()) {
      const translated = translateFrame(decoder.push(line), state)

      state = translated.state

      for (const event of translated.events) {
        assert.isTrue(Schema.is(EngineEventSchema)(event))
      }
    }
  })

  it("keeps the last assistant text for the done message", () => {
    const decoder = new OmpFrameDecoder()
    let state: OmpTranslationState = initialState
    let doneMessage: string | undefined

    for (const line of fixtureLines()) {
      const translated = translateFrame(decoder.push(line), state)

      state = translated.state

      for (const event of translated.events) {
        if ("outcome" in event) {
          doneMessage = event.message
        }
      }
    }

    assert.strictEqual(doneMessage, "Working on it")
  })

  it("stops at a cost-cap prompt_result instead of emitting done", () => {
    const frame = {
      type: "prompt_result",
      id: "p",
      agentInvoked: true,
      status: "error",
      error: { message: "budget", code: "cost_cap", retryable: false },
      sessionSettled: true,
    }

    const translated = translateFrame(frame, initialState)

    assert.isTrue(translated.state.costCap)
    assert.deepStrictEqual(translated.events, [])
  })
})
