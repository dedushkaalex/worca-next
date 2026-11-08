import {
  AGENT_AS_REQUIRES_TYPE,
  AGENT_INPUT_AS,
  AGENT_OUTPUT_STORES,
  AGENT_OUTPUT_WHEN,
  AGENT_PORT_TYPES,
  AGENT_RESERVED_PORT_ID,
  MAX_PORTS_PER_SIDE,
  PORT_ID_RE,
  type AgentInputPort,
  type AgentOutputPort,
} from "@worca-next/contracts"
import { isObject } from "./types.ts"

/** Shared collector + the raw sidecar shape the agent-meta normalizer reads. */
export type Raw = Record<string, unknown>
export type Ctx = { readonly errors: string[]; readonly warnings: string[] }
type Side = "inputs" | "outputs"

type PortHead = {
  readonly id: string
  readonly type: AgentInputPort["type"]
  readonly label?: string
  readonly description?: string
}

type PortCtx = Ctx & { readonly seen: Set<string>; readonly hasVerdict: boolean }

export const trimmed = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null

const portId = (raw: Record<string, unknown>, ctx: PortCtx, side: Side): string | undefined => {
  const id = typeof raw.id === "string" ? raw.id.trim() : ""

  const problem =
    id === AGENT_RESERVED_PORT_ID
      ? `${side}: port id "${AGENT_RESERVED_PORT_ID}" is reserved — the engine synthesizes the await gate port on every agent node`
      : PORT_ID_RE.test(id)
        ? ctx.seen.has(id)
          ? `${side}: duplicate port id "${id}"`
          : undefined
        : `${side}: bad port id "${id}"`

  if (problem !== undefined) {
    ctx.errors.push(problem)

    return undefined
  }

  ctx.seen.add(id)

  return id
}

const portHead = (raw: unknown, ctx: PortCtx, side: Side): PortHead | undefined => {
  if (!isObject(raw)) {
    ctx.errors.push(`${side}: each port must be an object`)

    return undefined
  }

  const id = portId(raw, ctx, side)

  if (id === undefined) {
    return undefined
  }

  const type = AGENT_PORT_TYPES.find((candidate) => candidate === raw.type)

  if (type === undefined) {
    ctx.errors.push(`${side}.${id}: type must be one of ${AGENT_PORT_TYPES.join(", ")}`)

    return undefined
  }

  if (type === "void" && (raw.filename !== undefined || raw.store !== undefined)) {
    ctx.errors.push(`${side}.${id}: void ports carry no filename or store`)
  }

  const label = trimmed(raw.label)
  const description = trimmed(raw.description)

  return {
    id,
    type,
    ...(label === null ? {} : { label }),
    ...(description === null ? {} : { description }),
  }
}

const readLoop = (raw: Raw, id: string, ctx: Ctx): { loop: boolean; required: boolean } => {
  const loop = Boolean(raw.loop)
  const required = raw.required === undefined ? true : Boolean(raw.required)

  if (loop && required) {
    ctx.warnings.push(
      `[agent-registry] inputs.${id}: loop:true forces required:false (a loop receiver is never a barrier)`,
    )
  }

  return { loop, required: loop ? false : required }
}

const readInputFlags = (
  head: PortHead,
  raw: Raw,
  ctx: Ctx,
): { readonly as: AgentInputPort["as"] | undefined; readonly expands: boolean } => {
  const expands = Boolean(raw.expands) && head.type === "json"

  if (Boolean(raw.expands) && head.type !== "json") {
    ctx.errors.push(`inputs.${head.id}: expands is only legal on json inputs`)
  }

  if (raw.as === undefined) {
    return { as: head.type === "void" ? undefined : "file", expands }
  }

  const as = AGENT_INPUT_AS.find((candidate) => candidate === raw.as)

  if (as === undefined) {
    ctx.errors.push(`inputs.${head.id}: as must be one of ${AGENT_INPUT_AS.join(", ")}`)

    return { as: undefined, expands }
  }

  const need = AGENT_AS_REQUIRES_TYPE[as]

  if (need === undefined ? head.type === "void" : head.type !== need) {
    ctx.errors.push(
      `inputs.${head.id}: as "${as}" requires a ${need ?? "non-void"} port (got ${head.type})`,
    )

    return { as: undefined, expands }
  }

  return { as, expands }
}

const inputPort = (raw: unknown, ctx: PortCtx): AgentInputPort | undefined => {
  const head = portHead(raw, ctx, "inputs")

  if (head === undefined || !isObject(raw)) {
    return undefined
  }

  const { loop, required } = readLoop(raw, head.id, ctx)
  const flags = readInputFlags(head, raw, ctx)

  return {
    ...head,
    required,
    ...(loop ? { loop: true } : {}),
    ...(flags.expands ? { expands: true } : {}),
    ...(flags.as === undefined ? {} : { as: flags.as }),
  }
}

type When = AgentOutputPort["when"] | undefined
type Store = AgentOutputPort["store"] | undefined

const readOutputFlags = (
  raw: Raw,
  ctx: PortCtx,
  input: { readonly id: string; readonly checkStore: boolean },
): { when: When; store: Store } => {
  const when = AGENT_OUTPUT_WHEN.find(
    (candidate) => candidate === (raw.when === undefined ? "always" : raw.when),
  )

  const store = AGENT_OUTPUT_STORES.find(
    (candidate) => candidate === (raw.store === undefined ? "run" : raw.store),
  )

  if (when === undefined) {
    ctx.errors.push(`outputs.${input.id}: when must be one of ${AGENT_OUTPUT_WHEN.join(", ")}`)
  } else if (when !== "always" && !ctx.hasVerdict) {
    ctx.errors.push(
      `outputs.${input.id}: when "${when}" requires the agent to declare verdict: { filename }`,
    )
  }

  if (input.checkStore && store === undefined) {
    ctx.errors.push(`outputs.${input.id}: store must be one of ${AGENT_OUTPUT_STORES.join(", ")}`)
  }

  return { when, store: input.checkStore ? store : undefined }
}

const outputPort = (raw: unknown, ctx: PortCtx): AgentOutputPort | undefined => {
  const head = portHead(raw, ctx, "outputs")

  if (head === undefined || !isObject(raw)) {
    return undefined
  }

  const checkStore = head.type !== "void"
  const flags = readOutputFlags(raw, ctx, { id: head.id, checkStore })
  const filename = checkStore ? trimmed(raw.filename) : null

  return {
    ...head,
    ...(flags.when === undefined ? {} : { when: flags.when }),
    ...(flags.store === undefined ? {} : { store: flags.store }),
    ...(filename === null ? {} : { filename }),
  }
}

const readPorts = <P extends AgentInputPort | AgentOutputPort>(
  raw: unknown,
  ctx: Ctx,
  options: {
    readonly side: Side
    readonly hasVerdict: boolean
    readonly read: (entry: unknown, ctx: PortCtx) => P | undefined
  },
): P[] => {
  const { side } = options

  if (!Array.isArray(raw)) {
    ctx.errors.push(`${side} must be an array`)

    return []
  }

  if (side === "outputs" && raw.length === 0) {
    ctx.errors.push("at least one output port is required")
  }

  if (raw.length > MAX_PORTS_PER_SIDE) {
    ctx.errors.push(`${side}: at most ${MAX_PORTS_PER_SIDE} ports per side (got ${raw.length})`)
  }

  const ports: P[] = []
  const portCtx: PortCtx = { ...ctx, seen: new Set<string>(), hasVerdict: options.hasVerdict }

  for (const entry of raw) {
    const port = options.read(entry, portCtx)

    if (port !== undefined) {
      ports.push(port)
    }
  }

  return ports
}

export const readInputPorts = (raw: unknown, ctx: Ctx): AgentInputPort[] =>
  readPorts(raw, ctx, { side: "inputs", hasVerdict: false, read: inputPort })

export const readOutputPorts = (raw: unknown, ctx: Ctx, hasVerdict: boolean): AgentOutputPort[] =>
  readPorts(raw, ctx, { side: "outputs", hasVerdict, read: outputPort })

/** The palette one-liner: the NON-VOID ids per side (an all-void side falls back
 *  to its declared ids so the sentence never degenerates). */
const summaryIds = (ports: readonly { readonly id: string; readonly type: string }[]): string[] => {
  const nonVoid = ports.filter((port) => port.type !== "void")

  return (nonVoid.length > 0 ? nonVoid : ports).map((port) => port.id)
}

export const portSummary = (
  inputs: readonly AgentInputPort[],
  outputs: readonly AgentOutputPort[],
): string => {
  const reads = summaryIds(inputs)
  const writes = summaryIds(outputs)

  if (writes.length === 0) {
    return reads.length > 0 ? `Reads ${reads.join(", ")}.` : ""
  }

  return reads.length === 0
    ? `Produces ${writes.join(", ")}.`
    : `Reads ${reads.join(", ")}; produces ${writes.join(", ")}.`
}
