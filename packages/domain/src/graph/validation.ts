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

const NODE_ID_RE = /^n_[a-z0-9]{1,32}$/
const KINDS = new Set(["agent", "script", "task", "end", "and", "or", "combine"])
const KEYED = new Set(["agent", "script"])

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const isGraphNode = (v: unknown): v is GraphNode =>
  isObject(v) &&
  typeof v.id === "string" &&
  typeof v.kind === "string" &&
  typeof v.x === "number" &&
  typeof v.y === "number"

const isGraphWire = (v: unknown): v is GraphWire =>
  isObject(v) &&
  typeof v.id === "string" &&
  isObject(v.from) &&
  typeof v.from.node === "string" &&
  typeof v.from.port === "string" &&
  isObject(v.to) &&
  typeof v.to.node === "string" &&
  typeof v.to.port === "string"

const findPort = (list: readonly Port[] | undefined, portId: string): Port | undefined =>
  list?.find((p) => p.id === portId)

const asNodes = (tpl: Record<string, unknown>): GraphNode[] =>
  Array.isArray(tpl.nodes) ? tpl.nodes.filter(isGraphNode) : []

const asWires = (tpl: Record<string, unknown>): GraphWire[] =>
  Array.isArray(tpl.wires) ? tpl.wires.filter(isGraphWire) : []

/**
 * Deterministic v2 graph validator. Pure: never throws on a malformed template,
 * collects every issue. Codes mirror the baseline (V1–V9); V10/V11 (loop
 * budgets and loop-entry rules) land with the loop classifier in P2.
 */
export function validateGraph(
  template: unknown,
  portsFn?: PortsFn,
  opts: { limits?: Partial<ValidationLimits>; allowUnplaceable?: boolean } = {},
): ValidationResult {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits }
  const errors: Issue[] = []
  const warnings: Issue[] = []

  const add = (
    code: string,
    message: string,
    extra: Omit<Partial<Issue>, "code" | "message"> = {},
  ) => errors.push({ code, message, ...extra })

  if (!isObject(template)) {
    add("V1", "template must be an object")
    return { ok: false, errors, warnings }
  }

  const tpl = template

  // V1 — shape, version, ceilings.
  if (tpl.version !== 2) {
    add("V1", `template version must be 2 (got ${JSON.stringify(tpl.version)})`)
  }
  if (!Array.isArray(tpl.nodes) || tpl.nodes.length === 0) {
    add("V1", "template must declare a non-empty nodes array")
  }

  if (!Array.isArray(tpl.wires)) {
    add("V1", "template must declare a wires array")
  }
  ;(Array.isArray(tpl.nodes) ? tpl.nodes : []).forEach((entry, i) => {
    if (!isObject(entry)) {
      add("V1", `nodes[${i}] must be an object (got ${JSON.stringify(entry)})`)
    }
  })

  ;(Array.isArray(tpl.wires) ? tpl.wires : []).forEach((entry, i) => {
    if (!isObject(entry)) {
      add("V1", `wires[${i}] must be an object (got ${JSON.stringify(entry)})`)
    }
  })

  if (asNodes(tpl).length > limits.maxNodes) {
    add("V1", `template has ${asNodes(tpl).length} nodes — the limit is ${limits.maxNodes}`)
  }

  const nodes = asNodes(tpl)
  const wires = asWires(tpl)

  if (wires.length > limits.maxWires) {
    add("V1", `template has ${wires.length} wires — the limit is ${limits.maxWires}`)
  }

  // V2 — ids and coordinates.
  const seenNodeIds = new Set<string>()

  for (const n of nodes) {
    const id = n.id

    if (typeof id !== "string" || !NODE_ID_RE.test(id)) {
      add("V2", `node id ${JSON.stringify(id)} must match ${NODE_ID_RE}`, { nodeId: id })
    } else if (seenNodeIds.has(id)) {
      add("V2", `duplicate node id '${id}'`, { nodeId: id })
    } else {
      seenNodeIds.add(id)
    }

    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
      add("V2", `node '${id}' must have finite x/y coordinates`, { nodeId: id })
    }
  }

  // V3 — kinds and keys.
  for (const n of nodes) {
    if (!KINDS.has(n.kind)) {
      add(
        "V3",
        `node '${n.id}' has unknown kind ${JSON.stringify(n.kind)} — expected one of ${[...KINDS].join(", ")}`,
        {
          nodeId: n.id,
        },
      )
    } else if (KEYED.has(n.kind) && !n.key) {
      add("V3", `${n.kind} node '${n.id}' must declare a key`, { nodeId: n.id })
    } else if (!KEYED.has(n.kind) && n.key !== undefined) {
      add("V3", `node '${n.id}' of kind '${n.kind}' must not declare a key`, { nodeId: n.id })
    }
  }

  const portsOf = (id: string): PortsResolution | undefined => {
    const p = portsFn?.(id)
    return p ?? undefined
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n] as const))

  // V4 — registry resolution (only when the caller can resolve ports).
  for (const n of nodes) {
    if (!KEYED.has(n.kind) || !n.key) {
      continue
    }
    const p = portsOf(n.id)
    if (!p) {
      continue
    }
    if (!p.known) {
      add("V4", `unknown ${n.kind} "${n.key}" — no such key in the registry`, { nodeId: n.id })
    } else if (!p.ported) {
      add("V4", `${n.kind} "${n.key}" has no v2 ports — port its sidecar to metaVersion 2`, {
        nodeId: n.id,
      })
    } else if (p.meta?.placeable === false && !opts.allowUnplaceable) {
      add("V4", `${n.kind} "${n.key}" declares placeable: false and cannot be a graph node`, {
        nodeId: n.id,
      })
    }
  }

  // V5 — wire endpoints and declared ports.
  const wiredInputs = new Set<string>()
  const inboundCount = new Map<string, number>()

  for (const w of wires) {
    if (!nodeById.has(w.from.node)) {
      add("V5", `wire '${w.id}' starts at unknown node '${w.from.node}'`, { wireId: w.id })
    }
    if (!nodeById.has(w.to.node)) {
      add("V5", `wire '${w.id}' ends at unknown node '${w.to.node}'`, { wireId: w.id })
    }
    wiredInputs.add(`${w.to.node}.${w.to.port}`)
    const key = `${w.to.node}.${w.to.port}`
    inboundCount.set(key, (inboundCount.get(key) ?? 0) + 1)
  }

  // V6 — duplicate wire ids and pairs.
  const seenWireIds = new Set<string>()
  const seenPairs = new Set<string>()

  for (const w of wires) {
    if (seenWireIds.has(w.id)) {
      add("V6", `duplicate wire id '${w.id}'`, { wireId: w.id })
    } else {
      seenWireIds.add(w.id)
    }
    const pair = `${w.from.node}.${w.from.port} -> ${w.to.node}.${w.to.port}`

    if (seenPairs.has(pair)) {
      add("V6", `duplicate wire ${pair}`, { wireId: w.id })
    } else {
      seenPairs.add(pair)
    }
  }

  // V7 — every input accepts at most one inbound wire.
  for (const [key, count] of inboundCount) {
    if (count > 1) {
      add(
        "V7",
        `input '${key}' already has an inbound wire — every input accepts at most one (fan in through an or card)`,
      )
    }
  }

  // V8 — port type compatibility.
  for (const w of wires) {
    const inPort = findPort(portsOf(w.to.node)?.inputs, w.to.port)
    if (!inPort || inPort.type === "any") {
      continue
    }
    const outPort = findPort(portsOf(w.from.node)?.outputs, w.from.port)
    if (!outPort) {
      continue
    }
    if (outPort.type !== inPort.type) {
      add(
        "V8",
        `wire '${w.id}' type mismatch: ${outPort.type} -> ${inPort.type} (${w.from.node}.${w.from.port} -> ${w.to.node}.${w.to.port})`,
        {
          wireId: w.id,
        },
      )
    }
  }

  // V9 — required inputs must be wired (synthetic gate ports excluded).
  for (const n of nodes) {
    if (!KEYED.has(n.kind)) {
      continue
    }
    const p = portsOf(n.id)
    if (!p?.ported) {
      continue
    }
    for (const inp of p.inputs) {
      if (!inp.required || inp.loop || inp.synthetic) {
        continue
      }
      if (!wiredInputs.has(`${n.id}.${inp.id}`)) {
        add("V9", `required input '${n.id}.${inp.id}' is unwired`, {
          nodeId: n.id,
          portId: inp.id,
          incomplete: true,
        })
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings }
}
