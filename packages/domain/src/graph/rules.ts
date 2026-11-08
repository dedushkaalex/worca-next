import {
  KEYED_KINDS,
  NODE_ID_RE,
  NODE_KINDS,
  type GraphNode,
  type GraphWire,
} from "@worca-next/contracts"
import { runLoopChecks } from "./loop-checks.ts"
import { classifyLoops } from "./loops.ts"
import { runSemanticChecks } from "./semantic-checks.ts"
import { sourceTypeContext, sourceTypeOf } from "./type-resolution.ts"
import {
  findPort,
  isObject,
  type AddIssue,
  type Issue,
  type PortsResolution,
  type ValidationLimits,
} from "./types.ts"

export type { AddIssue } from "./types.ts"
export { isObject } from "./types.ts"

const KINDS = new Set<string>(NODE_KINDS)
const KEYED = new Set<string>(KEYED_KINDS)

/** Baseline `!n.key`: any FALSY key (missing, empty string, null, 0) is V3's
 *  error, while a truthy non-string key stays "declared" like the baseline. The key
 *  is only interpolated into a message, never used as a string operand. */
const hasKey = (node: GraphNode): boolean => Boolean(node.key)

const isGraphNode = (value: unknown): value is GraphNode =>
  isObject(value) &&
  typeof value.id === "string" &&
  typeof value.kind === "string" &&
  typeof value.x === "number" &&
  typeof value.y === "number"

const isGraphWire = (value: unknown): value is GraphWire =>
  isObject(value) &&
  typeof value.id === "string" &&
  isObject(value.from) &&
  typeof value.from.node === "string" &&
  typeof value.from.port === "string" &&
  isObject(value.to) &&
  typeof value.to.node === "string" &&
  typeof value.to.port === "string"

export const asNodes = (tpl: Record<string, unknown>): GraphNode[] =>
  Array.isArray(tpl.nodes) ? tpl.nodes.filter(isGraphNode) : []

export const asWires = (tpl: Record<string, unknown>): GraphWire[] =>
  Array.isArray(tpl.wires) ? tpl.wires.filter(isGraphWire) : []

export const addIssue =
  (sink: Issue[]): AddIssue =>
  (code, message, extra = {}) => {
    const { level: _level, ...rest } = extra

    sink.push({ code, message, ...rest })
  }

const checkShape = (
  input: {
    tpl: Record<string, unknown>
    nodes: GraphNode[]
    wires: GraphWire[]
    limits: ValidationLimits
  },
  add: AddIssue,
): void => {
  const { tpl, nodes, wires, limits } = input

  if (tpl.version !== 2) {
    add("V1", `template version must be 2 (got ${JSON.stringify(tpl.version)})`)
  }

  if (!Array.isArray(tpl.nodes) || tpl.nodes.length === 0) {
    add("V1", "template must declare a non-empty nodes array")
  }

  if (!Array.isArray(tpl.wires)) {
    add("V1", "template must declare a wires array")
  }

  if (nodes.length > limits.maxNodes) {
    add("V1", `template has ${nodes.length} nodes — the limit is ${limits.maxNodes}`)
  }

  if (wires.length > limits.maxWires) {
    add("V1", `template has ${wires.length} wires — the limit is ${limits.maxWires}`)
  }
}

const checkIds = (nodes: GraphNode[], add: AddIssue): void => {
  const seen = new Set<string>()

  for (const node of nodes) {
    if (typeof node.id !== "string" || !NODE_ID_RE.test(node.id)) {
      add("V2", `node id ${JSON.stringify(node.id)} must match ${NODE_ID_RE}`, { nodeId: node.id })
    } else if (seen.has(node.id)) {
      add("V2", `duplicate node id '${node.id}'`, { nodeId: node.id })
    } else {
      seen.add(node.id)
    }

    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      add("V2", `node '${node.id}' must have finite x/y coordinates`, { nodeId: node.id })
    }
  }
}

const checkKinds = (nodes: GraphNode[], add: AddIssue): void => {
  for (const node of nodes) {
    if (!KINDS.has(node.kind)) {
      add(
        "V3",
        `node '${node.id}' has unknown kind ${JSON.stringify(node.kind)} — expected one of ${NODE_KINDS.join(", ")}`,
        { nodeId: node.id },
      )
    } else if (KEYED.has(node.kind) && !hasKey(node)) {
      add("V3", `${node.kind} node '${node.id}' must declare a key`, { nodeId: node.id })
    } else if (!KEYED.has(node.kind) && node.key !== undefined) {
      add("V3", `node '${node.id}' of kind '${node.kind}' must not declare a key`, {
        nodeId: node.id,
      })
    }
  }
}

const checkResolved = (
  input: {
    nodes: GraphNode[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    allowUnplaceable: boolean
  },
  add: AddIssue,
): void => {
  const { nodes, portsOf, allowUnplaceable } = input

  for (const node of nodes) {
    if (!KEYED.has(node.kind) || !hasKey(node)) {
      continue
    }

    const ports = portsOf(node.id)

    if (ports === undefined) {
      continue
    }

    if (!ports.known) {
      add("V4", `unknown ${node.kind} "${node.key}" — no such key in the registry`, {
        nodeId: node.id,
      })
    } else if (!ports.ported) {
      // Baseline hardcodes "agent" here even for a script node: the sidecar
      // migration sentence is the same for both keyed kinds.
      add("V4", `agent "${String(node.key)}" has no v2 ports — port its sidecar to metaVersion 2`, {
        nodeId: node.id,
      })
    } else if (ports.meta?.placeable === false && !allowUnplaceable) {
      add("V4", `${node.kind} "${node.key}" declares placeable: false and cannot be a graph node`, {
        nodeId: node.id,
      })
    }
  }
}

const checkWireEndpoints = (
  input: {
    wires: GraphWire[]
    nodeIds: ReadonlySet<string>
    portsOf: (nodeId: string) => PortsResolution | undefined
  },
  add: AddIssue,
): void => {
  const { wires, nodeIds, portsOf } = input

  for (const wire of wires) {
    const fromPorts = portsOf(wire.from.node)
    const toPorts = portsOf(wire.to.node)

    if (!nodeIds.has(wire.from.node)) {
      add("V5", `wire '${wire.id}' starts at unknown node '${wire.from.node}'`, { wireId: wire.id })
    } else if (
      fromPorts?.ported === true &&
      findPort(fromPorts.outputs, wire.from.port) === undefined
    ) {
      add(
        "V5",
        `wire '${wire.id}': '${wire.from.node}.${wire.from.port}' is not a declared output`,
        {
          wireId: wire.id,
        },
      )
    }

    if (!nodeIds.has(wire.to.node)) {
      add("V5", `wire '${wire.id}' ends at unknown node '${wire.to.node}'`, { wireId: wire.id })
    } else if (toPorts?.ported === true && findPort(toPorts.inputs, wire.to.port) === undefined) {
      add("V5", `wire '${wire.id}': '${wire.to.node}.${wire.to.port}' is not a declared input`, {
        wireId: wire.id,
      })
    }
  }
}

const checkDuplicateWires = (wires: GraphWire[], add: AddIssue): void => {
  const seenIds = new Set<string>()
  const seenPairs = new Set<string>()

  for (const wire of wires) {
    if (seenIds.has(wire.id)) {
      add("V6", `duplicate wire id '${wire.id}'`, { wireId: wire.id })
    } else {
      seenIds.add(wire.id)
    }

    const pair = `${wire.from.node}.${wire.from.port} -> ${wire.to.node}.${wire.to.port}`

    if (seenPairs.has(pair)) {
      add("V6", `duplicate wire ${pair}`, { wireId: wire.id })
    } else {
      seenPairs.add(pair)
    }
  }
}

/** V7: one issue per wire past the first on a given input (baseline's slice(1)). */
const checkSingleInbound = (wires: GraphWire[], add: AddIssue): void => {
  const byInput = new Map<string, GraphWire[]>()

  for (const wire of wires) {
    const key = `${wire.to.node}.${wire.to.port}`
    const inbound = byInput.get(key) ?? []

    inbound.push(wire)
    byInput.set(key, inbound)
  }

  for (const [key, inbound] of byInput) {
    for (const wire of inbound.slice(1)) {
      add(
        "V7",
        `input '${key}' already has an inbound wire — every input accepts at most one (fan in through an or card)`,
        { nodeId: wire.to.node, portId: wire.to.port, wireId: wire.id },
      )
    }
  }
}

const checkWireTypes = (
  input: {
    nodes: readonly GraphNode[]
    wires: readonly GraphWire[]
    portsOf: (nodeId: string) => PortsResolution | undefined
  },
  add: AddIssue,
): void => {
  const { nodes, wires, portsOf } = input
  const context = sourceTypeContext({ nodes, wires, portsOf })

  for (const wire of wires) {
    const inPort = findPort(portsOf(wire.to.node)?.inputs, wire.to.port)

    if (inPort === undefined || inPort.type === "any") {
      continue
    }

    const source = context.nodesById.get(wire.from.node)
    const outPort = findPort(portsOf(wire.from.node)?.outputs, wire.from.port)

    if (source === undefined || outPort === undefined) {
      continue
    }

    const sourceType = sourceTypeOf(context, source, outPort)

    if (sourceType === undefined || sourceType === inPort.type) {
      continue
    }

    add(
      "V8",
      `wire '${wire.id}' type mismatch: ${sourceType} -> ${inPort.type} (${wire.from.node}.${wire.from.port} -> ${wire.to.node}.${wire.to.port})`,
      { wireId: wire.id },
    )
  }
}

const checkRequiredInputs = (
  input: {
    nodes: GraphNode[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  const { nodes, portsOf, wiredInputs } = input

  for (const node of nodes) {
    if (!KEYED.has(node.kind)) {
      continue
    }

    const ports = portsOf(node.id)

    if (ports?.ported !== true) {
      continue
    }

    for (const port of ports.inputs) {
      if (port.required !== true || port.loop === true || port.synthetic === true) {
        continue
      }

      if (!wiredInputs.has(`${node.id}.${port.id}`)) {
        add("V9", `required input '${node.id}.${port.id}' is unwired`, {
          nodeId: node.id,
          portId: port.id,
          incomplete: true,
        })
      }
    }
  }
}

export const runChecks = (
  input: {
    tpl: Record<string, unknown>
    nodes: GraphNode[]
    wires: GraphWire[]
    limits: ValidationLimits
    portsOf: (nodeId: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
    allowUnplaceable: boolean
  },
  add: AddIssue,
): void => {
  const { tpl, nodes, wires, limits, portsOf, wiredInputs, allowUnplaceable } = input
  const nodeIds = new Set(nodes.map((node) => node.id))

  checkShape({ tpl, nodes, wires, limits }, add)
  checkIds(nodes, add)
  checkKinds(nodes, add)
  checkResolved({ nodes, portsOf, allowUnplaceable }, add)
  checkWireEndpoints({ wires, nodeIds, portsOf }, add)
  checkDuplicateWires(wires, add)
  checkSingleInbound(wires, add)
  checkWireTypes({ nodes, wires, portsOf }, add)
  checkRequiredInputs({ nodes, portsOf, wiredInputs }, add)
  const loops = classifyLoops(nodes, wires, portsOf)

  runLoopChecks({ nodes, wires, portsOf, wiredInputs, limits, loops }, add)
  runSemanticChecks({ tpl, nodes, wires, portsOf, wiredInputs, loops }, add)
}
