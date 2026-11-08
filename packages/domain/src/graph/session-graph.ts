import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { tarjanSccs, type LoopClassification } from "./loops.ts"

const FLOW_IN_CLOSURE = new Set<string>(["and", "or", "combine"])

/** The cards a session rides on: its members plus the flow cards inside them. */
export interface SessionClosure {
  readonly members: readonly string[]
  readonly closure: readonly string[]
  readonly flows: readonly string[]
  readonly internalWires: readonly string[]
  readonly entryWires: readonly string[]
  readonly exitWires: readonly string[]
  readonly crossingLoops: readonly string[]
}

/** Baseline `sessionGraph`'s derivation inputs (`portsFn` is replaced by the
 *  already-classified loop sets the caller resolved once). */
export interface SessionGraphInput {
  readonly nodes: readonly GraphNode[]
  readonly wires: readonly GraphWire[]
  readonly loops: LoopClassification
}

export interface SessionGraph {
  readonly byId: ReadonlyMap<string, GraphNode>
  readonly wires: readonly GraphWire[]
  readonly loopSet: ReadonlySet<string>
  readonly touching: ReadonlyMap<string, readonly GraphWire[]>
  readonly next: ReadonlyMap<string, ReadonlySet<string>>
  readonly prev: ReadonlyMap<string, ReadonlySet<string>>
  readonly byRank: (a: string, b: string) => number
}

const launchIndex = (launchOrder: readonly string[]): Map<string, number> =>
  new Map(launchOrder.map((id, index) => [id, index] as const))

const compareLaunch = (index: ReadonlyMap<string, number>, a: string, b: string): number => {
  const delta = (index.get(a) ?? index.size) - (index.get(b) ?? index.size)

  return delta === 0 ? (a < b ? -1 : a > b ? 1 : 0) : delta
}

const pickNext = (
  left: ReadonlySet<string>,
  indegree: ReadonlyMap<string, number>,
  before: (a: string, b: string) => number,
): string | null => {
  let pick: string | null = null

  for (const id of left) {
    if ((indegree.get(id) ?? 0) === 0 && (pick === null || before(id, pick) < 0)) {
      pick = id
    }
  }

  return pick
}

const initialIndegree = (
  ids: readonly string[],
  next: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> => {
  const indegree = new Map<string, number>(ids.map((id) => [id, 0] as const))

  for (const targets of next.values()) {
    for (const target of targets) {
      indegree.set(target, (indegree.get(target) ?? 0) + 1)
    }
  }

  return indegree
}

const drainRanks = (input: {
  readonly ids: readonly string[]
  readonly next: ReadonlyMap<string, ReadonlySet<string>>
  readonly indegree: Map<string, number>
  readonly before: (a: string, b: string) => number
}): { readonly rank: Map<string, number>; readonly left: Set<string> } => {
  const rank = new Map<string, number>()
  const left = new Set(input.ids)

  for (;;) {
    const pick = pickNext(left, input.indegree, input.before)

    if (pick === null) {
      break
    }

    left.delete(pick)
    rank.set(pick, rank.size)

    for (const target of input.next.get(pick) ?? []) {
      input.indegree.set(target, (input.indegree.get(target) ?? 0) - 1)
    }
  }

  return { rank, left }
}

/** Baseline `stepOrder`: Kahn over the non-loop wires; ties, and any card left
 *  on a cycle, break by the condensation launch order. */
const stepOrder = (input: {
  readonly ids: readonly string[]
  readonly next: ReadonlyMap<string, ReadonlySet<string>>
  readonly launchOrder: readonly string[]
}): Map<string, number> => {
  const index = launchIndex(input.launchOrder)
  const before = (a: string, b: string): number => compareLaunch(index, a, b)
  const indegree = initialIndegree(input.ids, input.next)
  const { rank, left } = drainRanks({ ids: input.ids, next: input.next, indegree, before })

  for (const id of [...left].toSorted(before)) {
    rank.set(id, rank.size)
  }

  return rank
}

const sccIndexOf = (sccs: readonly string[][]): Map<string, number> => {
  const sccOf = new Map<string, number>()

  sccs.forEach((scc, index) => {
    for (const id of scc) {
      sccOf.set(id, index)
    }
  })

  return sccOf
}

interface Condensation {
  readonly succ: readonly ReadonlySet<number>[]
  readonly indegree: number[]
  readonly minId: readonly string[]
}

const addCondensationEdge = (input: {
  readonly succ: readonly Set<number>[]
  readonly indegree: number[]
  readonly from: number | undefined
  readonly to: number | undefined
}): void => {
  const { from, to } = input

  if (from === undefined || to === undefined || from === to) {
    return
  }

  if (input.succ[from]?.has(to) === true) {
    return
  }

  input.succ[from]?.add(to)
  input.indegree[to] = (input.indegree[to] ?? 0) + 1
}

/** Baseline `condensationTopo`'s graph: SCC successors without parallel edges. */
const condensate = (sccs: readonly string[][], wires: readonly GraphWire[]): Condensation => {
  const sccOf = sccIndexOf(sccs)
  const succ = sccs.map(() => new Set<number>())
  const indegree = sccs.map(() => 0)

  for (const wire of wires) {
    addCondensationEdge({
      succ,
      indegree,
      from: sccOf.get(wire.from.node),
      to: sccOf.get(wire.to.node),
    })
  }

  return { succ, indegree, minId: sccs.map((scc) => scc[0] ?? "") }
}

const pickComponent = (
  remaining: ReadonlySet<number>,
  indegree: readonly number[],
  minId: readonly string[],
): number => {
  let pick = -1

  for (const index of remaining) {
    if ((indegree[index] ?? 0) === 0 && (pick < 0 || (minId[index] ?? "") < (minId[pick] ?? ""))) {
      pick = index
    }
  }

  return pick
}

/** Baseline `condensationTopo`: deterministic launch order, ties by min node id. */
const condensationTopo = (
  sccs: readonly string[][],
  wires: readonly GraphWire[],
): readonly string[] => {
  const { succ, indegree, minId } = condensate(sccs, wires)
  const remaining = new Set(sccs.map((_, index) => index))
  const order: string[] = []

  while (remaining.size > 0) {
    const pick = pickComponent(remaining, indegree, minId)

    if (pick < 0) {
      break
    }

    remaining.delete(pick)
    order.push(...(sccs[pick] ?? []))

    for (const target of succ[pick] ?? []) {
      indegree[target] = (indegree[target] ?? 0) - 1
    }
  }

  return order
}

const buildIndexes = (
  ids: readonly string[],
  wires: readonly GraphWire[],
  loopSet: ReadonlySet<string>,
): Pick<SessionGraph, "touching" | "next" | "prev"> => {
  const touching = new Map(ids.map((id) => [id, [] as GraphWire[]]))
  const next = new Map(ids.map((id) => [id, new Set<string>()]))
  const prev = new Map(ids.map((id) => [id, new Set<string>()]))

  for (const wire of wires) {
    touching.get(wire.from.node)?.push(wire)

    if (wire.to.node !== wire.from.node) {
      touching.get(wire.to.node)?.push(wire)
    }

    if (loopSet.has(wire.id) || wire.from.node === wire.to.node) {
      continue
    }

    next.get(wire.from.node)?.add(wire.to.node)
    prev.get(wire.to.node)?.add(wire.from.node)
  }

  return { touching, next, prev }
}

/** Baseline `sessionGraph`: the derivation's indexes, built once per call. */
export const buildSessionGraph = (input: SessionGraphInput): SessionGraph => {
  const byId = new Map(input.nodes.map((node) => [node.id, node] as const))
  const wires = input.wires.filter((wire) => byId.has(wire.from.node) && byId.has(wire.to.node))
  const loopSet = new Set(input.loops.loopWireIds)

  for (const wire of wires) {
    if (input.loops.loopInputs.has(`${wire.to.node}.${wire.to.port}`)) {
      loopSet.add(wire.id)
    }
  }

  const ids = [...byId.keys()]
  const indexes = buildIndexes(ids, wires, loopSet)

  const sccs = tarjanSccs(
    ids,
    wires.map((wire) => ({ from: wire.from.node, to: wire.to.node })),
  )

  const rank = stepOrder({
    ids,
    next: indexes.next,
    launchOrder: condensationTopo(sccs, wires),
  })

  return {
    byId,
    wires,
    loopSet,
    ...indexes,
    byRank: (a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0),
  }
}

const otherOf = (wire: GraphWire, id: string): string =>
  wire.from.node === id ? wire.to.node : wire.from.node

/** Drop, until stable, every flow card with a wire to or from outside members ∪ flows. */
const pruneFlows = (
  flows: Set<string>,
  touching: SessionGraph["touching"],
  members: ReadonlySet<string>,
): void => {
  let changed = true

  while (changed) {
    changed = false

    for (const flow of flows) {
      const touchesOutside = (touching.get(flow) ?? []).some((wire) => {
        const other = otherOf(wire, flow)

        return !members.has(other) && !flows.has(other)
      })

      if (touchesOutside) {
        flows.delete(flow)
        changed = true
      }
    }
  }
}

/** Baseline `closureFlows`: the pinned and/or/combine cards that ride inside. */
export const closureFlows = (graph: SessionGraph, members: ReadonlySet<string>): string[] => {
  const flows = new Set(
    [...graph.byId.values()]
      .filter((node) => FLOW_IN_CLOSURE.has(node.kind))
      .map((node) => node.id),
  )

  pruneFlows(flows, graph.touching, members)

  const seen = new Set(members)
  const todo = [...members]

  while (todo.length > 0) {
    const id = todo.pop() ?? ""

    for (const wire of graph.touching.get(id) ?? []) {
      const other = otherOf(wire, id)

      if ((members.has(other) || flows.has(other)) && !seen.has(other)) {
        seen.add(other)
        todo.push(other)
      }
    }
  }

  return [...flows].filter((flow) => seen.has(flow)).toSorted(graph.byRank)
}
