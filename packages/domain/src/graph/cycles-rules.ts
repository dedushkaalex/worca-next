import type { GraphWire } from "@worca-next/contracts"
import type { AddIssue, PortsResolution } from "./types.ts"

/** Decrement one Kahn in-degree; true when the node has now drained. */
const decrement = (indeg: Map<string, number>, id: string): boolean => {
  const left = (indeg.get(id) ?? 0) - 1

  indeg.set(id, left)

  return left === 0
}

/** Kahn over the unbudgeted wires: whatever never drains sits on an unbudgeted cycle. */
const drain = (scc: readonly string[], free: readonly GraphWire[]): Set<string> => {
  const indeg = new Map<string, number>(scc.map((id) => [id, 0] as const))

  for (const wire of free) {
    indeg.set(wire.to.node, (indeg.get(wire.to.node) ?? 0) + 1)
  }

  const queue = scc.filter((id) => indeg.get(id) === 0)
  const drained = new Set<string>()

  for (let at = 0; at < queue.length; at += 1) {
    const id = queue[at]

    if (id === undefined) {
      continue
    }

    drained.add(id)

    for (const wire of free) {
      if (wire.from.node === id && decrement(indeg, wire.to.node)) {
        queue.push(wire.to.node)
      }
    }
  }

  return drained
}

/**
 * V10: every cycle must cross a budgeted loop wire, not merely its component —
 * with the loop wires removed, what is left of the component must be acyclic.
 */
export const checkCycleBudgets = (
  input: {
    cycles: readonly string[][]
    liveWires: readonly GraphWire[]
    loopWireIds: ReadonlySet<string>
  },
  add: AddIssue,
): void => {
  const { cycles, liveWires, loopWireIds } = input

  for (const scc of cycles) {
    const members = new Set(scc)

    const inner = liveWires.filter(
      (wire) => members.has(wire.from.node) && members.has(wire.to.node),
    )

    const free = inner.filter((wire) => !loopWireIds.has(wire.id))
    const drained = drain(scc, free)

    if (drained.size === scc.length) {
      continue
    }

    const stuck = scc.filter((id) => !drained.has(id))

    const wiresOf = free.filter(
      (wire) => !drained.has(wire.from.node) && !drained.has(wire.to.node),
    )

    const wireIds = wiresOf.map((wire) => wire.id).join(", ") || "none"

    add(`V10`, `cycle without a blocking-source edge: ${stuck.join(", ")} (wires ${wireIds})`)
  }
}

interface LoopEntryContext {
  readonly portsOf: (id: string) => PortsResolution | undefined
  readonly loopInputs: ReadonlySet<string>
  readonly inbound: ReadonlyMap<string, GraphWire>
}

/** A node can start when every required, non-loop input is absent or fed from outside the cycle. */
const canStart = (id: string, members: ReadonlySet<string>, context: LoopEntryContext): boolean => {
  const ports = context.portsOf(id)

  if (ports === undefined || !ports.ported) {
    return true
  }

  return ports.inputs.every((port) => {
    const key = `${id}.${port.id}`

    if (port.required !== true || port.loop === true || context.loopInputs.has(key)) {
      return true
    }

    const wire = context.inbound.get(key)

    return wire !== undefined && !members.has(wire.from.node)
  })
}

/** V11: at least one member of every cycle must be able to start from outside it. */
export const checkLoopEntry = (
  input: {
    cycles: readonly string[][]
    portsOf: (id: string) => PortsResolution | undefined
    loopInputs: ReadonlySet<string>
    inbound: ReadonlyMap<string, GraphWire>
  },
  add: AddIssue,
): void => {
  const { cycles } = input

  for (const scc of cycles) {
    const members = new Set(scc)
    const startable = scc.some((id) => canStart(id, members, input))

    if (!startable) {
      add(
        `V11`,
        `deadlock: no node in cycle ${scc.join(", ")} can start — every member's required inputs come from inside the cycle`,
      )
    }
  }
}
