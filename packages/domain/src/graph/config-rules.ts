import {
  KNOWN_NODE_CONFIG,
  KNOWN_WIRE_CONFIG,
  type GraphNode,
  type GraphWire,
} from "@worca-next/contracts"
import type { AddIssue } from "./types.ts"

/** Session membership is owned by the session checks, not by the per-kind table. */
const SESSION_CONFIG_KEY = "session"

const knownConfigOf = (kind: GraphNode["kind"]): ReadonlySet<string> | undefined => {
  if (!Object.hasOwn(KNOWN_NODE_CONFIG, kind)) {
    return undefined
  }

  return KNOWN_NODE_CONFIG[kind]
}

/** V17 (nodes): report every `config` key the node's kind does not know. */
const checkNodeConfig = (nodes: readonly GraphNode[], add: AddIssue): void => {
  for (const node of nodes) {
    const known = knownConfigOf(node.kind)

    if (known === undefined) {
      continue
    }

    for (const key of Object.keys(node.config ?? {})) {
      if (known.has(key) || key === SESSION_CONFIG_KEY) {
        continue
      }

      add(
        "V17",
        `node '${node.id}' has unknown config key '${key}' for kind '${node.kind}' — preserved and ignored`,
        { nodeId: node.id },
      )
    }
  }
}

/** V17 (wires): report every wire `config` key outside the wire vocabulary. */
const checkWireConfig = (wires: readonly GraphWire[], add: AddIssue): void => {
  for (const wire of wires) {
    for (const key of Object.keys(wire.config ?? {})) {
      if (KNOWN_WIRE_CONFIG.has(key)) {
        continue
      }

      add("V17", `wire '${wire.id}' has unknown config key '${key}' — preserved and ignored`, {
        wireId: wire.id,
      })
    }
  }
}

/** V17: unknown config keys are preserved and ignored — warn so a typo is
 *  visible without rejecting the graph and without losing the authored value.
 *  TODO(T1.4): session settings (`template.sessions`, V25+) are not iterated yet. */
export const checkUnknownConfig = (
  input: { nodes: readonly GraphNode[]; wires: readonly GraphWire[] },
  add: AddIssue,
): void => {
  checkNodeConfig(input.nodes, add)
  checkWireConfig(input.wires, add)
}
