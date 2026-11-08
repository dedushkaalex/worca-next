import {
  AGENT_AS_REQUIRES_TYPE,
  AGENT_COLORS,
  AGENT_DEFAULT_ORDER,
  AGENT_DOMAIN_RE,
  AGENT_INPUT_AS,
  AGENT_KEY_RE,
  AGENT_META_KEYS,
  AGENT_OUTPUT_STORES,
  AGENT_OUTPUT_WHEN,
  AGENT_PORT_TYPES,
  AGENT_PROGRESS_STAGES,
  AGENT_RESERVED_PORT_ID,
  AGENT_RUNNER_TYPES,
  AGENT_SIDE_EFFECTS,
  MAX_PORTS_PER_SIDE,
  PORT_ID_RE,
  type AgentInputPort,
  type AgentMeta,
  type AgentOutputPort,
  type AgentVerdict,
} from "@worca-next/contracts"
import { isObject } from "./types.ts"

const KNOWN_KEYS = new Set<string>(AGENT_META_KEYS)

type Raw = Record<string, unknown>
type Ctx = { readonly errors: string[]; readonly warnings: string[] }
type PortCtx = Ctx & { readonly seen: Set<string>; readonly hasVerdict: boolean }

export type AgentMetaNormalizeResult = {
  readonly meta: AgentMeta | null
  readonly errors: string[]
  readonly warnings: string[]
}

/** The first `values` member equal to `value`, or `undefined` — narrows an
 *  unknown to a schema literal union without a cast. */
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((candidate) => candidate === value)

const trimmed = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null

const readVerdict = (raw: unknown, ctx: Ctx): AgentVerdict | undefined => {
  const file = isObject(raw) && typeof raw.filename === "string" ? raw.filename.trim() : ""

  if (raw !== undefined && file === "") {
    ctx.errors.push("verdict must be an object with a filename")

    return undefined
  }

  return raw === undefined ? undefined : { filename: file }
}

type PortHead = { readonly id: string; readonly type: AgentInputPort["type"] }
type Side = "inputs" | "outputs"

const portHead = (raw: unknown, ctx: PortCtx, side: Side): PortHead | undefined => {
  if (!isObject(raw)) {
    ctx.errors.push(`${side}: each port must be an object`)

    return undefined
  }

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

  const type = oneOf(AGENT_PORT_TYPES, raw.type)

  if (type === undefined) {
    ctx.errors.push(`${side}.${id}: type must be one of ${AGENT_PORT_TYPES.join(", ")}`)

    return undefined
  }

  return { id, type }
}

const readInputFlags = (
  head: PortHead,
  raw: Raw,
  ctx: Ctx,
): { readonly as: AgentInputPort["as"] | undefined; readonly expands: boolean } => {
  const expands = raw.expands === true && head.type === "json"

  if (raw.expands === true && head.type !== "json") {
    ctx.errors.push(`inputs.${head.id}: expands is only legal on json inputs`)
  }

  if (raw.as === undefined) {
    return { as: head.type === "void" ? undefined : "file", expands }
  }

  const as = oneOf(AGENT_INPUT_AS, raw.as)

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

const readLoop = (raw: Raw, id: string, ctx: Ctx): { loop: boolean; required: boolean } => {
  const loop = raw.loop === true
  const required = raw.required === undefined ? true : raw.required === true

  if (loop && required) {
    ctx.warnings.push(
      `[agent-registry] inputs.${id}: loop:true forces required:false (a loop receiver is never a barrier)`,
    )
  }

  return { loop, required: loop ? false : required }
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

type When = AgentOutputPort["when"] | undefined
type Store = AgentOutputPort["store"] | undefined

const readOutputFlags = (
  raw: Raw,
  ctx: PortCtx,
  input: { readonly id: string; readonly checkStore: boolean },
): { when: When; store: Store } => {
  const when = oneOf(AGENT_OUTPUT_WHEN, raw.when === undefined ? "always" : raw.when)
  const store = oneOf(AGENT_OUTPUT_STORES, raw.store === undefined ? "run" : raw.store)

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

  if (!checkStore && raw.store !== undefined) {
    ctx.errors.push(`outputs.${head.id}: void ports carry no filename or store`)
  }

  const flags = readOutputFlags(raw, ctx, { id: head.id, checkStore })

  return {
    ...head,
    ...(flags.when === undefined ? {} : { when: flags.when }),
    ...(flags.store === undefined ? {} : { store: flags.store }),
  }
}

type Runner = {
  readonly runnerType: AgentMeta["runnerType"]
  readonly order: number
  readonly verdict: AgentVerdict | undefined
}

const readRunner = (raw: Raw, ctx: Ctx): Runner => {
  const runner = oneOf(AGENT_RUNNER_TYPES, raw.runnerType)

  if (runner === undefined) {
    ctx.errors.push(`runnerType must be one of ${AGENT_RUNNER_TYPES.join(", ")}`)
  }

  const order = raw.order === undefined ? AGENT_DEFAULT_ORDER : Number(raw.order)

  if (!Number.isFinite(order)) {
    ctx.errors.push("order must be a number")
  }

  const verdict = readVerdict(raw.verdict, ctx)
  const runnerType = runner ?? "producer"

  if (runnerType === "verifier" && verdict === undefined) {
    ctx.errors.push('runnerType "verifier" requires verdict: { filename }')
  }

  return { runnerType, order, verdict }
}

type Enums = {
  readonly sideEffect: AgentMeta["sideEffect"] | undefined
  readonly progressStage: AgentMeta["progressStage"] | undefined
}

const readEnums = (raw: Raw, ctx: Ctx): Enums => {
  const sideEffect = oneOf(AGENT_SIDE_EFFECTS, raw.sideEffect)

  if (raw.sideEffect !== undefined && sideEffect === undefined) {
    ctx.errors.push(`sideEffect must be one of ${AGENT_SIDE_EFFECTS.join(", ")}`)
  }

  const progressStage = oneOf(AGENT_PROGRESS_STAGES, raw.progressStage)

  if (raw.progressStage !== undefined && progressStage === undefined) {
    ctx.errors.push(`progressStage must be one of ${AGENT_PROGRESS_STAGES.join(", ")}`)
  }

  return { sideEffect, progressStage }
}

const colorOf = (raw: Raw): AgentMeta["color"] => oneOf(AGENT_COLORS, raw.color) ?? "amber"

const domainOf = (raw: Raw): string =>
  typeof raw.domain === "string" && AGENT_DOMAIN_RE.test(raw.domain) ? raw.domain : "general"

const placeableOf = (raw: Raw): Partial<AgentMeta> =>
  raw.placeable === undefined || raw.placeable ? {} : { placeable: false }

const buildMeta = (
  input: {
    raw: Raw
    key: string
    runner: Runner
    enums: Enums
    inputs: AgentInputPort[]
    outputs: AgentOutputPort[]
  },
  ctx: Ctx,
): AgentMeta => {
  const { raw, key, runner, enums, inputs, outputs } = input

  const meta: AgentMeta = {
    metaVersion: 2,
    key,
    displayName: trimmed(raw.displayName) ?? key,
    description: typeof raw.description === "string" ? raw.description : "",
    color: colorOf(raw),
    domain: domainOf(raw),
    order: Number.isFinite(runner.order) ? runner.order : AGENT_DEFAULT_ORDER,
    runnerType: runner.runnerType,
    inputs,
    outputs,
    ...(runner.verdict === undefined ? {} : { verdict: runner.verdict }),
    ...(enums.sideEffect === undefined ? {} : { sideEffect: enums.sideEffect }),
    ...(enums.progressStage === undefined ? {} : { progressStage: enums.progressStage }),
    ...placeableOf(raw),
  }

  const preserved: Record<string, unknown> = {}

  for (const unknown of Object.keys(raw)) {
    if (KNOWN_KEYS.has(unknown)) {
      continue
    }

    ctx.warnings.push(`unknown meta key "${unknown}" — preserved and ignored`)
    preserved[unknown] = raw[unknown]
  }

  return Object.assign(meta, preserved)
}

const readIdentity = (raw: Raw, ctx: Ctx): string => {
  const key = typeof raw.key === "string" ? raw.key.trim() : ""

  if (key === "") {
    ctx.errors.push("key is required")
  } else if (!AGENT_KEY_RE.test(key)) {
    ctx.errors.push(`key "${key}" is not a valid agent key`)
  }

  if (raw.metaVersion !== 2) {
    ctx.errors.push("sidecar requires metaVersion 2")
  }

  return key
}

/** Mirror of the baseline `normalizeAgentMeta` for the core v2 surface: defaults,
 *  baseline-verbatim errors, the loop/required coercion warning, and preserved-
 *  and-warned unknown keys. Ask forms and the capability/workspace keys are
 *  recognized but normalized by T1.6b/later. */
export const normalizeAgentMeta = (raw: unknown): AgentMetaNormalizeResult => {
  const ctx: Ctx = { errors: [], warnings: [] }

  if (!isObject(raw)) {
    return { meta: null, errors: ["meta must be an object"], warnings: ctx.warnings }
  }

  const key = readIdentity(raw, ctx)
  const runner = readRunner(raw, ctx)
  const enums = readEnums(raw, ctx)
  const hasVerdict = runner.verdict !== undefined
  const inputOptions = { side: "inputs" as const, hasVerdict, read: inputPort }
  const outputOptions = { side: "outputs" as const, hasVerdict, read: outputPort }
  const inputs = readPorts(raw.inputs, ctx, inputOptions)
  const outputs = readPorts(raw.outputs, ctx, outputOptions)

  if (runner.runnerType === "clarifier" && !outputs.some((port) => port.type === "json")) {
    ctx.errors.push('runnerType "clarifier" requires at least one json output port')
  }

  const meta = buildMeta({ raw, key, runner, enums, inputs, outputs }, ctx)

  return { meta, errors: ctx.errors, warnings: ctx.warnings }
}
