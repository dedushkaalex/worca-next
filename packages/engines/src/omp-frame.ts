import { EngineError, type RunId } from "@worca-next/contracts"
import { Result } from "effect"

/** OMP RPC transport ceiling for one JSONL line (including newline). */
export const OMP_MAX_FRAME_BYTES = 1024 * 1024
/** OMP protocol v2 reassembly ceiling for one logical frame. */
export const OMP_MAX_REASSEMBLED_BYTES = 64 * 1024 * 1024
/** The v2 chunk payload ceiling (base64 in the frame, bytes after decode). */
export const OMP_CHUNK_PAYLOAD_BYTES = 256 * 1024
const MAX_CHUNKS = OMP_MAX_REASSEMBLED_BYTES / OMP_CHUNK_PAYLOAD_BYTES
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u

type Frame = Record<string, unknown>
type FrameResult<A> = Result.Result<A, EngineError>

const protocolError = (runId: RunId, message: string): EngineError =>
  new EngineError({ runId, reason: "protocol", message: `omp rpc protocol: ${message}` })

const fail = (runId: RunId, message: string): FrameResult<never> =>
  Result.fail(protocolError(runId, message))

const decodeText = (runId: RunId, bytes: Buffer): FrameResult<string> =>
  Result.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: () => protocolError(runId, "frame is not valid UTF-8"),
  })

const parseJson = (runId: RunId, text: string): FrameResult<unknown> =>
  Result.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => protocolError(runId, "frame is not valid JSON"),
  })

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const safeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value)

const isChunkId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128

const base64Of = (runId: RunId, data: unknown): FrameResult<string> => {
  if (
    typeof data !== "string" ||
    data.length === 0 ||
    data.length % 4 !== 0 ||
    !BASE64.test(data)
  ) {
    return fail(runId, "invalid rpc_chunk data")
  }

  return Result.succeed(data)
}

const chunkData = (runId: RunId, data: unknown): FrameResult<Buffer> =>
  Result.flatMap(base64Of(runId, data), (base64) => {
    const bytes = Buffer.from(base64, "base64")

    return bytes.byteLength > OMP_CHUNK_PAYLOAD_BYTES
      ? fail(runId, "rpc_chunk payload exceeds the transport limit")
      : Result.succeed(bytes)
  })

interface Chunk {
  readonly chunkId: string
  readonly index: number
  readonly count: number
  readonly byteLength: number
  readonly bytes: Buffer
}

const inBounds = (index: number, count: number, byteLength: number): boolean =>
  index >= 0 &&
  count >= 2 &&
  count <= MAX_CHUNKS &&
  index < count &&
  byteLength > OMP_MAX_FRAME_BYTES &&
  byteLength <= OMP_MAX_REASSEMBLED_BYTES

const parseChunk = (runId: RunId, frame: Frame): FrameResult<Chunk> => {
  const chunkId = frame["chunkId"]
  const index = frame["index"]
  const count = frame["count"]
  const byteLength = frame["byteLength"]

  if (!isChunkId(chunkId) || !safeInt(index) || !safeInt(count) || !safeInt(byteLength)) {
    return fail(runId, "invalid rpc_chunk metadata")
  }

  if (!inBounds(index, count, byteLength)) {
    return fail(runId, "rpc_chunk metadata out of bounds")
  }

  return Result.map(chunkData(runId, frame["data"]), (bytes) => ({
    chunkId,
    index,
    count,
    byteLength,
    bytes,
  }))
}

interface Pending {
  readonly chunkId: string
  readonly count: number
  readonly byteLength: number
  readonly chunks: Buffer[]
  readonly bytes: number
}

const startPending = (runId: RunId, chunk: Chunk): FrameResult<Pending> =>
  chunk.index === 0
    ? Result.succeed({
        chunkId: chunk.chunkId,
        count: chunk.count,
        byteLength: chunk.byteLength,
        chunks: [chunk.bytes],
        bytes: chunk.bytes.byteLength,
      })
    : fail(runId, "chunk sequence must start at index 0")

const appendPending = (runId: RunId, pending: Pending, chunk: Chunk): FrameResult<Pending> => {
  const matches =
    pending.chunkId === chunk.chunkId &&
    pending.count === chunk.count &&
    pending.byteLength === chunk.byteLength &&
    pending.chunks.length === chunk.index

  if (!matches) {
    return fail(runId, "chunk sequence mismatch")
  }

  const bytes = pending.bytes + chunk.bytes.byteLength

  return bytes > pending.byteLength
    ? fail(runId, "chunk sequence exceeds its declared length")
    : Result.succeed({ ...pending, chunks: [...pending.chunks, chunk.bytes], bytes })
}

const reassemble = (runId: RunId, pending: Pending): FrameResult<Frame> => {
  if (pending.bytes !== pending.byteLength) {
    return fail(runId, "chunk sequence length mismatch")
  }

  return Result.flatMap(decodeText(runId, Buffer.concat(pending.chunks)), (text) =>
    Result.flatMap(parseJson(runId, text), (frame) =>
      isRecord(frame)
        ? Result.succeed(frame)
        : fail(runId, "reassembled frame is not a JSON object"),
    ),
  )
}

/** Reassembles protocol-v2 `rpc_chunk` frames into logical frames; v1 frames
 *  pass through unchanged. One decoder instance per stdout stream. Decode
 *  failures are typed `EngineError/protocol` values, never thrown. */
export class OmpFrameDecoder {
  private pending: Pending | undefined
  private readonly runId: RunId

  constructor(runId: RunId) {
    this.runId = runId
  }

  push(line: string): FrameResult<Frame> {
    if (Buffer.byteLength(line, "utf8") + 1 > OMP_MAX_FRAME_BYTES) {
      return fail(this.runId, "frame exceeds the transport limit")
    }

    return Result.flatMap(parseJson(this.runId, line), (frame) =>
      isRecord(frame)
        ? frame["type"] === "rpc_chunk"
          ? this.pushChunk(parseChunk(this.runId, frame))
          : this.pushFrame(frame)
        : fail(this.runId, "frame is not a JSON object"),
    )
  }

  private pushFrame(frame: Frame): FrameResult<Frame> {
    return this.pending === undefined
      ? Result.succeed(frame)
      : fail(this.runId, "chunk sequence interrupted")
  }

  private pushChunk(chunk: FrameResult<Chunk>): FrameResult<Frame> {
    return Result.flatMap(chunk, (value) => {
      const pending =
        this.pending === undefined
          ? startPending(this.runId, value)
          : appendPending(this.runId, this.pending, value)

      return Result.flatMap(pending, (next) => this.finishChunk(next))
    })
  }

  private finishChunk(pending: Pending): FrameResult<Frame> {
    if (pending.chunks.length < pending.count) {
      this.pending = pending

      return Result.succeed({ type: "rpc_chunk" })
    }

    this.pending = undefined

    return reassemble(this.runId, pending)
  }
}

export const promptCommand = (id: string, prompt: string): string =>
  JSON.stringify({ id, type: "prompt", message: prompt })

export const negotiateCommand = (): string =>
  JSON.stringify({ id: "negotiate", type: "negotiate_protocol", protocolVersion: 2 })

export const stateCommand = (): string => JSON.stringify({ id: "state", type: "get_state" })

export const abortCommand = (): string => JSON.stringify({ id: "abort", type: "abort" })
