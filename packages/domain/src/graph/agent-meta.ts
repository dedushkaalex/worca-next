import {
  AGENT_COLORS,
  AGENT_DEFAULT_ORDER,
  AGENT_DOMAIN_RE,
  AGENT_KEY_RE,
  AGENT_META_KEYS,
  AGENT_MODELED_META_KEYS,
  AGENT_PROGRESS_STAGES,
  AGENT_RUNNER_TYPES,
  AGENT_SIDE_EFFECTS,
  type AgentInputPort,
  type AgentMeta,
  type AgentOutputPort,
  type AgentVerdict,
  type AskForms,
} from "@worca-next/contracts"
import { normalizeAskBlock, type DroppedAskForm } from "./agent-meta-ask.ts"
import {
  portSummary,
  readInputPorts,
  readOutputPorts,
  trimmed,
  type Ctx,
  type Raw,
} from "./agent-meta-ports.ts"
import { isObject } from "./types.ts"

const KNOWN_KEYS = new Set<string>(AGENT_META_KEYS)
const MODELED_KEYS = new Set<string>(AGENT_MODELED_META_KEYS)
const PATH_SEPARATOR = /[\\/]/u

export type AgentMetaNormalizeResult = {
  readonly meta: AgentMeta | null
  readonly errors: string[]
  readonly warnings: string[]
  /** The structured `ask` drop channel: the same entries the warnings compose,
   *  so a consumer (registry/store) never has to parse warning text. */
  readonly droppedForms: readonly DroppedAskForm[]
}

/** The first `values` member equal to `value`, or `undefined` — narrows an
 *  unknown to a schema literal union without a cast. */
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((candidate) => candidate === value)

/** Baseline `readVerdict`: an object with a plain-basename filename. */
const readVerdict = (raw: unknown, ctx: Ctx): AgentVerdict | undefined => {
  const filename = isObject(raw) && typeof raw.filename === "string" ? raw.filename.trim() : ""

  if (raw === undefined) {
    return undefined
  }

  if (filename === "") {
    ctx.errors.push("verdict must be an object with a filename")

    return undefined
  }

  if (PATH_SEPARATOR.test(filename) || filename.includes("..")) {
    ctx.errors.push(`verdict filename "${filename}" must be a plain basename`)

    return undefined
  }

  return { filename }
}

type Runner = {
  readonly runnerType: AgentMeta["runnerType"]
  readonly order: number
  readonly verdict: AgentVerdict | undefined
}

/** Runner type, order and the verdict it implies. */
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

/** Baseline order: the optional enums are checked AFTER the ports. */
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

const displayNameOf = (raw: Raw, key: string): string => trimmed(raw.displayName) ?? key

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
    ask: AskForms | undefined
  },
  ctx: Ctx,
): AgentMeta => {
  const { raw, key, runner, enums, inputs, outputs, ask } = input

  const meta: AgentMeta = {
    metaVersion: 2,
    key,
    displayName: displayNameOf(raw, key),
    description: typeof raw.description === "string" ? raw.description : "",
    color: colorOf(raw),
    domain: domainOf(raw),
    order: Number.isFinite(runner.order) ? runner.order : AGENT_DEFAULT_ORDER,
    runnerType: runner.runnerType,
    inputs,
    outputs,
    portSummary: portSummary(inputs, outputs),
    ...(runner.verdict === undefined ? {} : { verdict: runner.verdict }),
    ...(enums.sideEffect === undefined ? {} : { sideEffect: enums.sideEffect }),
    ...(enums.progressStage === undefined ? {} : { progressStage: enums.progressStage }),
    ...placeableOf(raw),
    ...(ask === undefined ? {} : { ask }),
  }

  // Known-but-deferred baseline keys are preserved verbatim without a warning;
  // only truly unknown keys are reported. Either way nothing is stripped.
  const preserved: Record<string, unknown> = {}

  for (const name of Object.keys(raw)) {
    if (MODELED_KEYS.has(name)) {
      continue
    }

    if (!KNOWN_KEYS.has(name)) {
      ctx.warnings.push(`unknown meta key "${name}" — preserved and ignored`)
    }

    preserved[name] = raw[name]
  }

  return Object.assign(meta, preserved)
}

/** The ask block's own unknown keys (everything but `forms`), preserved only
 *  alongside at least one surviving form — the baseline omits `ask` entirely
 *  when every form is rejected, and a depth/byte-rejected block keeps nothing. */
const askExtras = (raw: Raw): Record<string, unknown> => {
  if (!isObject(raw.ask) || !isObject(raw.ask.forms)) {
    return {}
  }

  // `Object.fromEntries` defines own properties, so a JSON `__proto__` key is
  // preserved as data instead of hitting the prototype setter.
  return Object.fromEntries(Object.entries(raw.ask).filter(([name]) => name !== "forms"))
}

/** Normalize the `ask` block and warn about every dropped form like the
 *  baseline (`BAD_ASK_FORM: <agent>/<form>: <reason>`); the meta carries the
 *  surviving forms only. */
const readAsk = (
  raw: Raw,
  key: string,
  ctx: Ctx,
): { readonly ask: AskForms | undefined; readonly dropped: readonly DroppedAskForm[] } => {
  const block = normalizeAskBlock(raw.ask)

  for (const dropped of block.dropped) {
    ctx.warnings.push(
      `[agent-registry] BAD_ASK_FORM: ${key || "<unkeyed>"}/${dropped.id}: ${dropped.reason}`,
    )
  }

  const ask =
    Object.keys(block.forms).length === 0 ? undefined : { ...askExtras(raw), forms: block.forms }

  return { ask, dropped: block.dropped }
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

/** Mirror of the baseline `normalizeAgentMeta` for the core v2 surface it
 *  materializes: defaults, baseline-verbatim errors for those fields, the
 *  loop/required coercion warning. The `ask` block is normalized for the SHAPE
 *  gate only (layout walk/dialect/auto-answer are later tickets); dropped forms
 *  warn like the baseline and are also returned structured. Known-but-deferred baseline
 *  keys are preserved verbatim without warning; truly unknown keys are preserved
 *  and warned about. The capability/workspace keys, the `agentFile` basename
 *  rule, non-void output `filename` presence and the executable gate-1 checks
 *  (widget catalog/data dialect/auto-answer) are later tickets. */
export const normalizeAgentMeta = (raw: unknown): AgentMetaNormalizeResult => {
  const ctx: Ctx = { errors: [], warnings: [] }

  if (!isObject(raw)) {
    return {
      meta: null,
      errors: ["meta must be an object"],
      warnings: ctx.warnings,
      droppedForms: [],
    }
  }

  const key = readIdentity(raw, ctx)
  const runner = readRunner(raw, ctx)
  const hasVerdict = runner.verdict !== undefined
  const inputs = readInputPorts(raw.inputs, ctx)
  const outputs = readOutputPorts(raw.outputs, ctx, hasVerdict)

  if (runner.runnerType === "clarifier" && !outputs.some((port) => port.type === "json")) {
    ctx.errors.push('runnerType "clarifier" requires at least one json output port')
  }

  const enums = readEnums(raw, ctx)
  const asked = readAsk(raw, key, ctx)
  const meta = buildMeta({ raw, key, runner, enums, inputs, outputs, ask: asked.ask }, ctx)

  return { meta, errors: ctx.errors, warnings: ctx.warnings, droppedForms: asked.dropped }
}
