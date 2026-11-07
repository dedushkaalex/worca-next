import {
  AWAIT_PORT_ID,
  KEYED_KINDS,
  type GraphNode,
  type GraphWire,
  type Port,
} from "@worca-next/contracts"
import type { AddIssue, PortsResolution } from "./types.ts"

type PortsOf = (nodeId: string) => PortsResolution | undefined

const KEYED = new Set<string>(KEYED_KINDS)

const findPort = (ports: readonly Port[] | undefined, portId: string): Port | undefined =>
  ports?.find((port) => port.id === portId)

/** The ports only when V4 already resolved them — an unresolved node is its issue, not ours. */
const resolvedPorts = (portsOf: PortsOf, nodeId: string): PortsResolution | undefined => {
  const ports = portsOf(nodeId)

  return ports !== undefined && ports.ported ? ports : undefined
}

/** An entry is a ported node declaring no inputs; an unresolved node is never an entry. */
const isEntry = (portsOf: PortsOf, nodeId: string): boolean => {
  const ports = resolvedPorts(portsOf, nodeId)

  return ports !== undefined && ports.inputs.length === 0
}

const buildOutgoing = (liveWires: readonly GraphWire[]): Map<string, string[]> => {
  const outgoing = new Map<string, string[]>()

  for (const wire of liveWires) {
    const targets = outgoing.get(wire.from.node) ?? []

    targets.push(wire.to.node)
    outgoing.set(wire.from.node, targets)
  }

  return outgoing
}

/** Breadth-first walk over live wires; every node reached from an entry is reachable. */
const markReached = (
  entries: readonly string[],
  outgoing: ReadonlyMap<string, string[]>,
): Set<string> => {
  const queue = [...entries]
  const reached = new Set<string>(queue)

  for (const id of queue) {
    for (const next of outgoing.get(id) ?? []) {
      if (reached.has(next)) {
        continue
      }

      reached.add(next)
      queue.push(next)
    }
  }

  return reached
}

/** V15: every node must be reachable from a ported zero-input node through live wires. */
export const checkReachability = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: PortsOf
    liveWires: readonly GraphWire[]
  },
  add: AddIssue,
): void => {
  const entries = input.nodes
    .filter((node) => isEntry(input.portsOf, node.id))
    .map((node) => node.id)

  const reached = markReached(entries, buildOutgoing(input.liveWires))

  for (const node of input.nodes) {
    if (!reached.has(node.id)) {
      add("V15", `node '${node.id}' is unreachable from any entry`, { nodeId: node.id })
    }
  }
}

interface DoubleFireContext {
  readonly nodesById: ReadonlyMap<string, GraphNode>
  readonly portsOf: PortsOf
  readonly inbound: ReadonlyMap<string, GraphWire>
  readonly loopInputs: ReadonlySet<string>
}

/** `when` defaults to "always" — an absent or empty declaration is an always output. */
const whenOf = (port: Port | undefined): string => {
  const when = port?.when

  return when === undefined || when.length === 0 ? "always" : when
}

/** One input that can fire the node's gate on every re-run (baseline V18 exemptions). */
const isAlwaysPayload = (context: DoubleFireContext, nodeId: string, port: Port): boolean => {
  if (port.id === AWAIT_PORT_ID || port.synthetic === true || port.type === "void") {
    return false
  }

  if (port.loop === true || context.loopInputs.has(`${nodeId}.${port.id}`)) {
    return false
  }

  const wire = context.inbound.get(`${nodeId}.${port.id}`)

  if (wire === undefined || context.nodesById.get(wire.from.node)?.kind === "task") {
    return false
  }

  const source = context.portsOf(wire.from.node)

  return whenOf(findPort(source?.outputs, wire.from.port)) === "always"
}

const countAlwaysPayloads = (
  context: DoubleFireContext,
  nodeId: string,
  inputs: readonly Port[],
): number => {
  let paired = 0

  for (const port of inputs) {
    if (isAlwaysPayload(context, nodeId, port)) {
      paired += 1
    }
  }

  return paired
}

const doubleFireMessage = (node: GraphNode, paired: number): string =>
  `${node.kind} node '${node.id}' has ${paired} always-sourced payload inputs` +
  " without awaitAll — it may double-fire on re-runs" +
  " (enable Await-all or insert an AND card)"

/** V18: two or more always-sourced payload inputs can double-fire a keyed node on re-runs. */
export const checkDoubleFire = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: PortsOf
    inbound: ReadonlyMap<string, GraphWire>
    loopInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  const context: DoubleFireContext = {
    nodesById: new Map(input.nodes.map((node) => [node.id, node] as const)),
    portsOf: input.portsOf,
    inbound: input.inbound,
    loopInputs: input.loopInputs,
  }

  for (const node of input.nodes) {
    if (!KEYED.has(node.kind) || Boolean(node.config?.awaitAll)) {
      continue
    }

    const ports = resolvedPorts(input.portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    const paired = countAlwaysPayloads(context, node.id, ports.inputs)

    if (paired >= 2) {
      add("V18", doubleFireMessage(node, paired), { nodeId: node.id })
    }
  }
}
