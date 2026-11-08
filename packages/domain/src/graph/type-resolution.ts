import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { findPort, type PortsResolution } from "./types.ts"

/** What V8/V12 read to resolve a wire's payload type: the graph's nodes, their
 *  ports and every wire (an `or` source resolves through its inbound wires). */
export interface SourceTypeContext {
  readonly nodesById: ReadonlyMap<string, GraphNode>
  readonly portsOf: (nodeId: string) => PortsResolution | undefined
  readonly wires: readonly GraphWire[]
}

/** One construction site for the resolver context: nodes, wires and their ports. */
export const sourceTypeContext = (input: {
  readonly nodes: readonly GraphNode[]
  readonly wires: readonly GraphWire[]
  readonly portsOf: (nodeId: string) => PortsResolution | undefined
}): SourceTypeContext => ({
  nodesById: new Map(input.nodes.map((node) => [node.id, node] as const)),
  portsOf: input.portsOf,
  wires: input.wires,
})

/** `inK` order: the numeric suffix, then the wire id (baseline's stable order). */
const portIndex = (portId: string): number => {
  const match = /^in(\d+)$/u.exec(portId)

  return match?.[1] === undefined ? Number.MAX_SAFE_INTEGER : Number(match[1])
}

const compareWires = (a: GraphWire, b: GraphWire): number => {
  const byPort = portIndex(a.to.port) - portIndex(b.to.port)

  return byPort === 0 ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : byPort
}

/** One inbound wire of an or: its concrete source type, a chained or's type, or undefined. */
const orInboundType = (
  input: SourceTypeContext,
  wire: GraphWire,
  seen: Set<string>,
): PortType | undefined => {
  const source = input.nodesById.get(wire.from.node)

  if (source === undefined) {
    return undefined
  }

  const outPort = findPort(input.portsOf(source.id)?.outputs, wire.from.port)

  if (outPort === undefined) {
    return undefined
  }

  if (outPort.type !== "any") {
    return outPort.type
  }

  return source.kind === "or" ? resolveOrType(input, source.id, seen) : undefined
}

/**
 * The or card's payload type: the first inbound source carrying a concrete type,
 * walking chained `or` nodes and guarding cycles (`undefined` = unresolvable —
 * the baseline's null, already V12's unwired-in error).
 */
const resolveOrType = (
  input: SourceTypeContext,
  orId: string,
  seen: Set<string>,
): PortType | undefined => {
  if (seen.has(orId)) {
    return undefined
  }

  seen.add(orId)

  const inbound = input.wires.filter((wire) => wire.to.node === orId).toSorted(compareWires)

  for (const wire of inbound) {
    const type = orInboundType(input, wire, seen)

    if (type !== undefined) {
      return type
    }
  }

  return undefined
}

/**
 * The payload type a source carries (baseline `sourceTypeOf`): the declared output
 * type, except on an `or` card, which resolves through its inbound wires (chained,
 * cycle-guarded). `undefined` = unresolvable, so callers skip the wire like the
 * baseline skips null; a declared `any` on a NON-or stays `any` and is compared.
 */
export const sourceTypeOf = (
  input: SourceTypeContext,
  source: GraphNode | undefined,
  outPort: Port | undefined,
): PortType | undefined => {
  const declared = outPort?.type

  if (declared !== undefined && declared !== "any") {
    return declared
  }

  if (source?.kind === "or") {
    return resolveOrType(input, source.id, new Set())
  }

  return declared
}

/** The payload type a wire carries; `undefined` = unresolvable (V12 owns an `or` with no inbound). */
export const wireSourceType = (input: SourceTypeContext, wire: GraphWire): PortType | undefined => {
  const source = input.nodesById.get(wire.from.node)

  if (source === undefined) {
    return undefined
  }

  const outPort = findPort(input.portsOf(source.id)?.outputs, wire.from.port)

  return sourceTypeOf(input, source, outPort)
}
