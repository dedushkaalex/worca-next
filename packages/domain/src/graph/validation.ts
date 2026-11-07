import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { liveWiresOf } from "./loops.ts"
import { asNodes, asWires, addIssue, isObject, runChecks, type AddIssue } from "./rules.ts"
import {
  DEFAULT_LIMITS,
  type Issue,
  type PortsFn,
  type PortsResolution,
  type ValidationLimits,
  type ValidationResult,
} from "./types.ts"

export type {
  Issue,
  PortsFn,
  PortsResolution,
  ValidationLimits,
  ValidationResult,
} from "./types.ts"
export { DEFAULT_LIMITS } from "./types.ts"

/** Baseline rule levels: V15–V19 are warnings (the graph is legal, but suspicious). */
const WARNING_CODES: ReadonlySet<string> = new Set(["V15", "V16", "V17", "V18", "V19"])

interface GraphContext {
  readonly tpl: Record<string, unknown>
  readonly limits: ValidationLimits
  readonly nodes: GraphNode[]
  readonly wires: GraphWire[]
  readonly wiredInputs: ReadonlySet<string>
  readonly portsOf: (nodeId: string) => PortsResolution | undefined
}

const buildContext = (
  tpl: Record<string, unknown>,
  portsFn: PortsFn | undefined,
  limits: ValidationLimits,
): GraphContext => {
  const nodes = asNodes(tpl)
  const wires = asWires(tpl)

  const liveWires = liveWiresOf(
    new Map(nodes.map((node) => [node.id, node] as const)),
    wires,
    (nodeId) => portsFn?.(nodeId) ?? undefined,
  )

  return {
    tpl,
    limits,
    nodes,
    wires,
    wiredInputs: new Set(liveWires.map((wire) => `${wire.to.node}.${wire.to.port}`)),
    portsOf: (nodeId) => portsFn?.(nodeId) ?? undefined,
  }
}

const collect = (
  input: {
    template: Record<string, unknown>
    portsFn: PortsFn | undefined
    opts: { limits?: Partial<ValidationLimits>; allowUnplaceable?: boolean }
  },
  add: AddIssue,
): void => {
  const { template, portsFn, opts } = input
  const limits = { ...DEFAULT_LIMITS, ...opts.limits }
  const ctx = buildContext(template, portsFn, limits)

  runChecks(
    {
      tpl: ctx.tpl,
      nodes: ctx.nodes,
      wires: ctx.wires,
      limits,
      portsOf: ctx.portsOf,
      wiredInputs: ctx.wiredInputs,
      allowUnplaceable: opts.allowUnplaceable === true,
    },
    add,
  )
}

/**
 * Deterministic v2 graph validator. Pure: never throws on a malformed template,
 * collects every issue. Codes mirror the baseline V1–V24, V25–V30 and V31:
 * V1–V9 structural, V10/V11 loop budgets and entry, V12 flow cards,
 * V13 verdict/budget wiring, V14–V18 semantic warnings/errors, V19–V21
 * terminals, V23/V24 agent config, V25–V30 sessions, V31 role reviews
 * (V22 is the script-config ticket T1.4b).
 */
export function validateGraph(
  template: unknown,
  portsFn?: PortsFn,
  opts: { limits?: Partial<ValidationLimits>; allowUnplaceable?: boolean } = {},
): ValidationResult {
  const errors: Issue[] = []
  const warnings: Issue[] = []

  if (!isObject(template)) {
    addIssue(errors)("V1", "template must be an object")

    return { ok: false, errors, warnings }
  }

  const add: AddIssue = (code, message, extra) => {
    const warning = extra?.level === "W" || (extra?.level === undefined && WARNING_CODES.has(code))

    addIssue(warning ? warnings : errors)(code, message, extra)
  }

  collect({ template, portsFn, opts }, add)

  return { ok: errors.length === 0, errors, warnings }
}
