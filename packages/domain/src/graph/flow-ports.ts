import type { GraphNode, Port } from "@worca-next/contracts"
import type { PortsResolution } from "./types.ts"

/** The domain-owned flow-card ports: `task`, `end` and the `and/or/combine`
 *  gates. This is the ONE source for both the executor/preflight and the
 *  validator (`validateGraph(snapshot, portsFn)`); keyed nodes (`agent`,
 *  `script`) come from their sidecars via the registry. */
export const FLOW_KINDS = Object.freeze(["task", "end", "and", "or", "combine"] as const)
export type FlowKind = (typeof FLOW_KINDS)[number]

const GATE_KINDS: ReadonlySet<string> = new Set(["and", "or", "combine"])
/** A gate without a usable `config.arity` still resolves two inputs, so the
 *  wiring rules (V5/V12) can run; V12 itself reports the invalid arity. */
const DEFAULT_GATE_ARITY = 2

const isFlowKind = (kind: string): kind is FlowKind =>
  (FLOW_KINDS as readonly string[]).includes(kind)

const inside = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 8

/** Legacy-oracle gate output types (`packages/parity/scripts/graph-differential-
 *  fixtures.mjs`): `and` is a void join, `or` publishes `any`, `combine` `md`. */
const gateOutputType = (kind: "and" | "or" | "combine"): Port["type"] =>
  kind === "and" ? "void" : kind === "combine" ? "md" : "any"

const gateInputs = (arity: number): ReadonlyArray<Port> =>
  Array.from({ length: arity }, (_, index) => ({
    id: `in${index + 1}`,
    type: "md" as const,
    required: true,
  }))

const gate = (node: GraphNode, kind: "and" | "or" | "combine"): PortsResolution => {
  const configured = node.config?.arity
  const arity = inside(configured) ? configured : DEFAULT_GATE_ARITY

  return {
    known: true,
    ported: true,
    inputs: gateInputs(arity),
    outputs: [{ id: "out", type: gateOutputType(kind), when: "always" }],
    meta: { verdict: false },
  }
}

/** Ports for one flow-card node, or `undefined` for a keyed/unknown kind. The
 *  values mirror the legacy oracle port table (the parity divergence from the
 *  simplified spec wording is recorded in `docs/domain/agent-registry.md`). */
export const flowPorts = (node: GraphNode): PortsResolution | undefined => {
  if (!isFlowKind(node.kind)) {
    return undefined
  }

  if (node.kind === "task") {
    return { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
  }

  if (node.kind === "end") {
    return {
      known: true,
      ported: true,
      inputs: [{ id: "result", type: "md", required: true }],
      outputs: [],
    }
  }

  return gate(node, node.kind)
}

/** A node's kind is a flow card (its ports are engine-owned, not registry-owned). */
export const isFlowNode = (node: GraphNode): boolean =>
  GATE_KINDS.has(node.kind) || node.kind === "task" || node.kind === "end"
