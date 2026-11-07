import type { GraphNode, GraphWire, Port } from "@worca-next/contracts"

export interface Issue {
  code: string
  message: string
  nodeId?: string
  wireId?: string
  portId?: string
  /** The graph is unfinished here, not wrong (composer shows work to do). */
  incomplete?: boolean
}

export interface PortsResolution {
  known: boolean
  ported: boolean
  inputs: readonly Port[]
  outputs: readonly Port[]
  meta?: { placeable?: boolean }
}

export type PortsFn = (nodeId: string) => PortsResolution | null | undefined

export interface ValidationLimits {
  maxNodes: number
  maxWires: number
}

export interface ValidationResult {
  ok: boolean
  errors: Issue[]
  warnings: Issue[]
}

export const DEFAULT_LIMITS: ValidationLimits = { maxNodes: 80, maxWires: 200 }

const NODE_ID_RE = /^n_[a-z0-9]{1,32}$/u
const KINDS = new Set(["agent", "script", "task", "end", "and", "or", "combine"])
const KEYED = new Set(["agent", "script"])

type AddIssue = (
  code: string,
  message: string,
  extra?: Omit<Partial<Issue>, "code" | "message">,
) => void

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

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

const findPort = (ports: readonly Port[] | undefined, portId: string): Port | undefined =>
  ports?.find((port) => port.id === portId)

const asNodes = (tpl: Record<string, unknown>): GraphNode[] =>
  Array.isArray(tpl.nodes) ? tpl.nodes.filter(isGraphNode) : []

const asWires = (tpl: Record<string, unknown>): GraphWire[] =>
  Array.isArray(tpl.wires) ? tpl.wires.filter(isGraphWire) : []

const addIssue =
  (sink: Issue[]): AddIssue =>
  (code, message, extra = {}) => {
    sink.push({ code, message, ...extra })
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
      add("V3", `node '${node.id}' has unknown kind ${JSON.stringify(node.kind)}`, {
        nodeId: node.id,
      })
    } else if (KEYED.has(node.kind) && node.key === undefined) {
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
    if (!KEYED.has(node.kind) || node.key === undefined) {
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
      add("V4", `${node.kind} "${node.key}" has no v2 ports — port its sidecar to metaVersion 2`, {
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
  wires: GraphWire[],
  nodeIds: ReadonlySet<string>,
  add: AddIssue,
): void => {
  for (const wire of wires) {
    if (!nodeIds.has(wire.from.node)) {
      add("V5", `wire '${wire.id}' starts at unknown node '${wire.from.node}'`, { wireId: wire.id })
    }

    if (!nodeIds.has(wire.to.node)) {
      add("V5", `wire '${wire.id}' ends at unknown node '${wire.to.node}'`, { wireId: wire.id })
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

const checkSingleInbound = (wires: GraphWire[], add: AddIssue): void => {
  const counts = new Map<string, number>()

  for (const wire of wires) {
    const key = `${wire.to.node}.${wire.to.port}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  for (const [key, count] of counts) {
    if (count > 1) {
      add("V7", `input '${key}' already has an inbound wire — every input accepts at most one`)
    }
  }
}

const checkWireTypes = (
  input: { wires: GraphWire[]; portsOf: (nodeId: string) => PortsResolution | undefined },
  add: AddIssue,
): void => {
  const { wires, portsOf } = input
  for (const wire of wires) {
    const inPort = findPort(portsOf(wire.to.node)?.inputs, wire.to.port)

    if (inPort === undefined || inPort.type === "any") {
      continue
    }

    const outPort = findPort(portsOf(wire.from.node)?.outputs, wire.from.port)

    if (outPort === undefined) {
      continue
    }

    if (outPort.type !== inPort.type) {
      add("V8", `wire '${wire.id}' type mismatch: ${outPort.type} -> ${inPort.type}`, {
        wireId: wire.id,
      })
    }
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
  const add = addIssue(errors)

  if (!isObject(template)) {
    add("V1", "template must be an object")
    return { ok: false, errors, warnings }
  }

  const tpl = template
  const limits = { ...DEFAULT_LIMITS, ...opts.limits }
  const nodes = asNodes(tpl)
  const wires = asWires(tpl)
  const nodeIds = new Set(nodes.map((node) => node.id))
  const wiredInputs = new Set(wires.map((wire) => `${wire.to.node}.${wire.to.port}`))
  const portsOf = (nodeId: string): PortsResolution | undefined => portsFn?.(nodeId) ?? undefined

  checkShape({ tpl, nodes, wires, limits }, add)
  checkIds(nodes, add)
  checkKinds(nodes, add)
  checkResolved({ nodes, portsOf, allowUnplaceable: opts.allowUnplaceable === true }, add)
  checkWireEndpoints(wires, nodeIds, add)
  checkDuplicateWires(wires, add)
  checkSingleInbound(wires, add)
  checkWireTypes({ wires, portsOf }, add)
  checkRequiredInputs({ nodes, portsOf, wiredInputs }, add)

  return { ok: errors.length === 0, errors, warnings }
}
