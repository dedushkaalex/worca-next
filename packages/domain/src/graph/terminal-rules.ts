import { AWAIT_PORT_ID, KEYED_KINDS, type GraphNode, type GraphWire } from "@worca-next/contracts"
import { findPort, resolvedPorts, type AddIssue, type PortsResolution } from "./types.ts"

/** Baseline's `inK` gate inputs: a blocking wire into an AND/OR valve is by design. */
const IN_PORT_RE = /^in\d+$/u
const KEYED = new Set<string>(KEYED_KINDS)

/** Where a blocking source may legally land: a loop input or an explicit flow sink. */
const isTerminal = (
  target: GraphNode,
  portId: string,
  loopInputs: ReadonlySet<string>,
): boolean => {
  if (loopInputs.has(`${target.id}.${portId}`)) {
    return true
  }

  if ((target.kind === "and" || target.kind === "or") && IN_PORT_RE.test(portId)) {
    return true
  }

  if (target.kind === "end" && portId === "result") {
    return true
  }

  return KEYED.has(target.kind) && portId === AWAIT_PORT_ID
}

/** V19 (warning): a blocking source may only land on a loop input or an explicit flow sink. */
export const checkBlockingTerminals = (
  input: {
    liveWires: readonly GraphWire[]
    nodeById: ReadonlyMap<string, GraphNode>
    portsOf: (id: string) => PortsResolution | undefined
    loopInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  const { liveWires, nodeById, portsOf, loopInputs } = input

  for (const wire of liveWires) {
    const when = findPort(portsOf(wire.from.node)?.outputs, wire.from.port)?.when

    if (when !== "blocking") {
      continue
    }

    const target = nodeById.get(wire.to.node)

    if (target === undefined || isTerminal(target, wire.to.port, loopInputs)) {
      continue
    }

    add(
      "V19",
      `blocking output '${wire.from.node}.${wire.from.port}' is wired into '${wire.to.node}.${wire.to.port}', which is not a loop input`,
      { wireId: wire.id },
    )
  }
}

/** V20: exactly one task node, with zero inputs and a live wire out of its `task` output. */
export const checkTaskNode = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (id: string) => PortsResolution | undefined
    liveWires: readonly GraphWire[]
  },
  add: AddIssue,
): void => {
  const { nodes, portsOf, liveWires } = input
  const taskNodes = nodes.filter((node) => node.kind === "task")

  if (taskNodes.length !== 1) {
    add("V20", `a template must declare exactly one task node (found ${taskNodes.length})`)
  }

  for (const node of taskNodes) {
    const ports = resolvedPorts(portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    if (ports.inputs.length > 0) {
      add("V20", `task node '${node.id}' must declare zero inputs`, { nodeId: node.id })
    }

    const wired = liveWires.some((wire) => wire.from.node === node.id && wire.from.port === "task")

    if (!wired) {
      add("V20", `task node '${node.id}' output 'task' must have at least one wire`, {
        nodeId: node.id,
        incomplete: true,
      })
    }
  }
}

/** V21: exactly one end node, with zero outputs and a wired `result` input. */
export const checkEndNode = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (id: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  const { nodes, portsOf, wiredInputs } = input
  const endNodes = nodes.filter((node) => node.kind === "end")

  if (endNodes.length !== 1) {
    add("V21", `a template must declare exactly one end node (found ${endNodes.length})`)
  }

  for (const node of endNodes) {
    const ports = resolvedPorts(portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    if (ports.outputs.length > 0) {
      add("V21", `end node '${node.id}' must declare zero outputs`, { nodeId: node.id })
    }

    if (!wiredInputs.has(`${node.id}.result`)) {
      add("V21", `end node '${node.id}' input 'result' must be wired`, {
        nodeId: node.id,
        incomplete: true,
      })
    }
  }
}
