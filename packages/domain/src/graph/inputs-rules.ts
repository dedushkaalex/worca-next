import { KEYED_KINDS, type GraphNode } from "@worca-next/contracts"
import type { AddIssue, PortsResolution } from "./types.ts"

const KEYED = new Set<string>(KEYED_KINDS)

/** The ports only when V4 already resolved them — an unresolved node is its issue, not ours. */
const resolvedPorts = (
  portsOf: (nodeId: string) => PortsResolution | undefined,
  nodeId: string,
): PortsResolution | undefined => {
  const ports = portsOf(nodeId)

  return ports !== undefined && ports.ported ? ports : undefined
}

/** V14: an `expands` input fans a decomposition out, so it can only carry json. */
export const checkExpands = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (nodeId: string) => PortsResolution | undefined
  },
  add: AddIssue,
): void => {
  for (const node of input.nodes) {
    const ports = resolvedPorts(input.portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    for (const port of ports.inputs) {
      if (port.expands === true && port.type !== "json") {
        add(
          "V14",
          `input '${node.id}.${port.id}' declares expands but is '${port.type}' — expands inputs must be json`,
          { nodeId: node.id, portId: port.id },
        )
      }
    }
  }
}

/** A barrier input that actually re-fires the wait: wired payload inputs, never loop gates. */
const countBarrierInputs = (input: {
  nodeId: string
  ports: PortsResolution
  wiredInputs: ReadonlySet<string>
  loopInputs: ReadonlySet<string>
}): number => {
  let count = 0

  for (const port of input.ports.inputs) {
    const key = `${input.nodeId}.${port.id}`

    if (port.loop === true || input.loopInputs.has(key) || !input.wiredInputs.has(key)) {
      continue
    }

    count += 1
  }

  return count
}

/** V16: awaitAll waits for at least two wired payload inputs; fewer makes the barrier a no-op. */
export const checkAwaitAll = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
    loopInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  for (const node of input.nodes) {
    const awaitAll = Boolean(node.config?.awaitAll)

    if (!KEYED.has(node.kind) || !awaitAll) {
      continue
    }

    const ports = resolvedPorts(input.portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    const wired = countBarrierInputs({
      nodeId: node.id,
      ports,
      wiredInputs: input.wiredInputs,
      loopInputs: input.loopInputs,
    })

    if (wired < 2) {
      add(
        "V16",
        `node '${node.id}' sets awaitAll but has ${wired} wired non-loop input(s) — the barrier is a no-op`,
        { nodeId: node.id },
      )
    }
  }
}
