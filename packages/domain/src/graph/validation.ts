import type { GraphNode, GraphWire } from "@worca-next/contracts"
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
  const nodeIds = new Set(nodes.map((node) => node.id))
  const liveWires = wires.filter((wire) => nodeIds.has(wire.from.node) && nodeIds.has(wire.to.node))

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
 * collects every issue. Codes mirror the baseline V1–V9; V10/V11 (loop budgets
 * and loop-entry rules) land with the loop classifier in P2.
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

  collect({ template, portsFn, opts }, addIssue(errors))

  return { ok: errors.length === 0, errors, warnings }
}
