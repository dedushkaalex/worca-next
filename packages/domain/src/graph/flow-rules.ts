import {
  OUTPUT_WHEN,
  type GraphNode,
  type GraphWire,
  type Port,
  type PortType,
} from "@worca-next/contracts"
import type { AddIssue, PortsResolution, ValidationLimits } from "./types.ts"

/** The flow cards whose input count is `config.arity` (baseline V12's local set). */
const ARITY_KINDS = new Set<string>(["and", "or", "combine"])
const WHENS = new Set<string>(OUTPUT_WHEN)

type PortsOf = (nodeId: string) => PortsResolution | undefined

const findPort = (ports: readonly Port[] | undefined, portId: string): Port | undefined =>
  ports?.find((port) => port.id === portId)

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value)

/** The ports only when V4 already resolved them — an unresolved node is its issue, not ours. */
const resolvedPorts = (portsOf: PortsOf, nodeId: string): PortsResolution | undefined => {
  const ports = portsOf(nodeId)

  return ports !== undefined && ports.ported ? ports : undefined
}

/** `inK` order: the numeric suffix, then the wire id (baseline's stable inbound order). */
const portIndex = (portId: string): number => {
  const match = /^in(\d+)$/u.exec(portId)

  return match?.[1] === undefined ? Number.MAX_SAFE_INTEGER : Number(match[1])
}

const compareWires = (a: GraphWire, b: GraphWire): number => {
  const byPort = portIndex(a.to.port) - portIndex(b.to.port)

  return byPort === 0 ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : byPort
}

const typeOfOutput = (ports: PortsResolution | undefined, portId: string): PortType | undefined =>
  findPort(ports?.outputs, portId)?.type

interface SourceContext {
  readonly nodesById: ReadonlyMap<string, GraphNode>
  readonly portsOf: PortsOf
  readonly wires: readonly GraphWire[]
}

const orThroughWire = (
  input: SourceContext,
  wire: GraphWire,
  seen: Set<string>,
): PortType | undefined => {
  const source = input.nodesById.get(wire.from.node)

  if (source === undefined) {
    return undefined
  }

  const type = typeOfOutput(input.portsOf(source.id), wire.from.port)

  if (type !== undefined && type !== "any") {
    return type
  }

  return source.kind === "or" ? orSourceType(input, source.id, seen) : undefined
}

/**
 * The type an `or` forwards: the first inbound source with a concrete type, walked
 * through chained `or` nodes (baseline resolveOrOutType). `undefined` = unresolvable.
 */
const orSourceType = (
  input: SourceContext,
  orId: string,
  seen: Set<string>,
): PortType | undefined => {
  if (seen.has(orId)) {
    return undefined
  }

  seen.add(orId)

  const inbound = input.wires.filter((wire) => wire.to.node === orId).toSorted(compareWires)

  for (const wire of inbound) {
    const type = orThroughWire(input, wire, seen)

    if (type !== undefined) {
      return type
    }
  }

  return undefined
}

/** The payload type a wire carries (baseline sourceTypeOf), `any` included. */
const sourceType = (input: SourceContext, wire: GraphWire): PortType | undefined => {
  const source = input.nodesById.get(wire.from.node)

  if (source === undefined) {
    return undefined
  }

  const type = typeOfOutput(input.portsOf(source.id), wire.from.port)

  if (type !== undefined && type !== "any") {
    return type
  }

  if (source.kind === "or") {
    return orSourceType(input, source.id, new Set())
  }

  return type
}

const checkArity = (node: GraphNode, limits: ValidationLimits, add: AddIssue): void => {
  const arity = node.config?.arity

  if (arity === undefined) {
    return
  }

  if (!isInteger(arity) || arity < limits.minArity || arity > limits.maxArity) {
    add(
      "V12",
      `${node.kind} node '${node.id}' needs an integer arity between ${limits.minArity} and ${limits.maxArity} (got ${JSON.stringify(arity)})`,
      { nodeId: node.id },
    )
  }
}

const checkGateInputs = (
  input: { node: GraphNode; ports: PortsResolution; wiredInputs: ReadonlySet<string> },
  add: AddIssue,
): void => {
  for (const port of input.ports.inputs) {
    if (input.wiredInputs.has(`${input.node.id}.${port.id}`)) {
      continue
    }

    add(
      "V12",
      `${input.node.kind} node '${input.node.id}' has unwired input '${port.id}' — every inK must be wired`,
      { nodeId: input.node.id, portId: port.id },
    )
  }
}

const checkOrHomogeneity = (
  input: {
    node: GraphNode
    ports: PortsResolution
    nodesById: ReadonlyMap<string, GraphNode>
    portsOf: PortsOf
    wires: readonly GraphWire[]
  },
  add: AddIssue,
): void => {
  const typed: { readonly wireId: string; readonly type: PortType }[] = []

  for (const wire of input.wires) {
    if (wire.to.node !== input.node.id) {
      continue
    }

    if (findPort(input.ports.inputs, wire.to.port) === undefined) {
      continue
    }

    const type = sourceType(
      { nodesById: input.nodesById, portsOf: input.portsOf, wires: input.wires },
      wire,
    )

    if (type !== undefined) {
      typed.push({ wireId: wire.id, type })
    }
  }

  const distinct = [...new Set(typed.map((entry) => entry.type))]

  if (distinct.length < 2) {
    return
  }

  add(
    "V12",
    `or node '${input.node.id}' has heterogeneous inbound types (${distinct.join(", ")}) — every wire into an or must carry the same payload type`,
    { nodeId: input.node.id, wireIds: typed.map((entry) => entry.wireId) },
  )
}

/** V12: gate arity bounds, every inK wired, and or-homogeneous inbound payload types. */
export const checkFlowArity = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: PortsOf
    wiredInputs: ReadonlySet<string>
    wires: readonly GraphWire[]
    limits: ValidationLimits
  },
  add: AddIssue,
): void => {
  const nodesById = new Map(input.nodes.map((node) => [node.id, node] as const))

  for (const node of input.nodes) {
    if (!ARITY_KINDS.has(node.kind)) {
      continue
    }

    checkArity(node, input.limits, add)

    const ports = resolvedPorts(input.portsOf, node.id)

    if (ports === undefined) {
      continue
    }

    checkGateInputs({ node, ports, wiredInputs: input.wiredInputs }, add)

    if (node.kind === "or") {
      checkOrHomogeneity(
        { node, ports, nodesById, portsOf: input.portsOf, wires: input.wires },
        add,
      )
    }
  }
}

const checkOutputWhen = (node: GraphNode, ports: PortsResolution, add: AddIssue): void => {
  for (const out of ports.outputs) {
    const declared = out.when ?? "always"
    const when = declared.length === 0 ? "always" : declared

    if (!WHENS.has(when)) {
      add(
        `V13`,
        `output '${node.id}.${out.id}' declares unknown when ${JSON.stringify(out.when)}`,
        {
          nodeId: node.id,
          portId: out.id,
        },
      )
    } else if (when !== "always" && ports.meta?.verdict !== true) {
      add(
        `V13`,
        `output '${node.id}.${out.id}' is when:'${when}' but the node produces no verdict`,
        {
          nodeId: node.id,
          portId: out.id,
        },
      )
    }
  }
}

const checkWireBudget = (
  wire: GraphWire,
  loopWireIds: ReadonlySet<string>,
  add: AddIssue,
): void => {
  const budget = wire.config?.maxCycles

  if (budget === undefined) {
    return
  }

  if (!isInteger(budget) || budget < 1) {
    add(
      `V13`,
      `wire '${wire.id}' maxCycles must be an integer >= 1 (got ${JSON.stringify(budget)})`,
      {
        wireId: wire.id,
      },
    )
  }

  if (!loopWireIds.has(wire.id)) {
    add("V13", `wire '${wire.id}' carries maxCycles but is not a loop wire`, { wireId: wire.id })
  }
}

/** V13: declared output `when` needs a verdict; `maxCycles` lives on loop wires only. */
export const checkVerdictWiring = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: PortsOf
    wires: readonly GraphWire[]
    loopWireIds: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  for (const node of input.nodes) {
    const ports = resolvedPorts(input.portsOf, node.id)

    if (ports !== undefined) {
      checkOutputWhen(node, ports, add)
    }
  }

  for (const wire of input.wires) {
    checkWireBudget(wire, input.loopWireIds, add)
  }
}
