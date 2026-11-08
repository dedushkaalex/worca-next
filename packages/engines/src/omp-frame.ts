/** OMP RPC transport ceiling for one JSONL line (including newline). */
export const OMP_MAX_FRAME_BYTES = 1024 * 1024
/** OMP protocol v2 reassembly ceiling for one logical frame. */
export const OMP_MAX_REASSEMBLED_BYTES = 64 * 1024 * 1024
/** The v2 chunk payload ceiling (base64 in the frame, bytes after decode). */
export const OMP_CHUNK_PAYLOAD_BYTES = 256 * 1024
const MAX_CHUNKS = OMP_MAX_REASSEMBLED_BYTES / OMP_CHUNK_PAYLOAD_BYTES
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const fail = (message: string): never => {
  throw new Error(`omp rpc protocol: ${message}`)
}

const safeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value)

const isChunkId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128

const base64Of = (data: unknown): string => {
  const valid =
    typeof data === "string" && data.length > 0 && data.length % 4 === 0 && BASE64.test(data)

  return valid ? data : fail("invalid rpc_chunk data")
}

const chunkData = (data: unknown): Buffer => {
  const bytes = Buffer.from(base64Of(data), "base64")

  return bytes.byteLength > OMP_CHUNK_PAYLOAD_BYTES
    ? fail("rpc_chunk payload exceeds the transport limit")
    : bytes
}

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

const parseChunk = (frame: Record<string, unknown>): Chunk => {
  const chunkId = frame["chunkId"]
  const index = frame["index"]
  const count = frame["count"]
  const byteLength = frame["byteLength"]

  if (!isChunkId(chunkId) || !safeInt(index) || !safeInt(count) || !safeInt(byteLength)) {
    return fail("invalid rpc_chunk metadata")
  }

  if (!inBounds(index, count, byteLength)) {
    return fail("rpc_chunk metadata out of bounds")
  }

  return { chunkId, index, count, byteLength, bytes: chunkData(frame["data"]) }
}

interface Pending {
  readonly chunkId: string
  readonly count: number
  readonly byteLength: number
  readonly chunks: Buffer[]
  readonly bytes: number
}

const startPending = (chunk: Chunk): Pending => {
  if (chunk.index !== 0) {
    fail("chunk sequence must start at index 0")
  }

  return {
    chunkId: chunk.chunkId,
    count: chunk.count,
    byteLength: chunk.byteLength,
    chunks: [chunk.bytes],
    bytes: chunk.bytes.byteLength,
  }
}

const appendPending = (pending: Pending, chunk: Chunk): Pending => {
  const matches =
    pending.chunkId === chunk.chunkId &&
    pending.count === chunk.count &&
    pending.byteLength === chunk.byteLength &&
    pending.chunks.length === chunk.index

  if (!matches) {
    fail("chunk sequence mismatch")
  }

  const bytes = pending.bytes + chunk.bytes.byteLength

  return bytes > pending.byteLength
    ? fail("chunk sequence exceeds its declared length")
    : { ...pending, chunks: [...pending.chunks, chunk.bytes], bytes }
}

const reassemble = (pending: Pending): Record<string, unknown> => {
  if (pending.bytes !== pending.byteLength) {
    fail("chunk sequence length mismatch")
  }

  const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(pending.chunks))
  const frame: unknown = JSON.parse(json)

  return isRecord(frame) ? frame : fail("reassembled frame is not a JSON object")
}

/** Reassembles protocol-v2 `rpc_chunk` frames into logical frames; v1 frames
 *  pass through unchanged. One decoder instance per stdout stream. */
export class OmpFrameDecoder {
  private pending: Pending | undefined

  push(line: string): Record<string, unknown> {
    if (Buffer.byteLength(line, "utf8") + 1 > OMP_MAX_FRAME_BYTES) {
      fail("frame exceeds the transport limit")
    }

    const parsed: unknown = JSON.parse(line)

    if (!isRecord(parsed)) {
      return fail("frame is not a JSON object")
    }

    return parsed["type"] === "rpc_chunk"
      ? this.pushChunk(parseChunk(parsed))
      : this.pushFrame(parsed)
  }

  private pushFrame(frame: Record<string, unknown>): Record<string, unknown> {
    return this.pending === undefined ? frame : fail("chunk sequence interrupted")
  }

  private pushChunk(chunk: Chunk): Record<string, unknown> {
    const pending =
      this.pending === undefined ? startPending(chunk) : appendPending(this.pending, chunk)

    if (pending.chunks.length < pending.count) {
      this.pending = pending

      return { type: "rpc_chunk" }
    }

    this.pending = undefined

    return reassemble(pending)
  }
}

export const promptCommand = (id: string, prompt: string): string =>
  JSON.stringify({ id, type: "prompt", message: prompt })

export const negotiateCommand = (): string =>
  JSON.stringify({ id: "negotiate", type: "negotiate_protocol", protocolVersion: 2 })

export const stateCommand = (): string => JSON.stringify({ id: "state", type: "get_state" })

export const abortCommand = (): string => JSON.stringify({ id: "abort", type: "abort" })
