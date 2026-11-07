import type { GraphNode, GraphWire, Port } from "@worca-next/contracts"
import type { PortsResolution } from "./types.ts"

/** Iterative Tarjan: deterministic order, no recursion-depth dependence. */

interface TarjanState {
  readonly adj: ReadonlyMap<string, string[]>
  readonly index: Map<string, number>
  readonly low: Map<string, number>
  readonly onStack: Set<string>
  readonly stack: string[]
  readonly sccs: string[][]
  counter: number
}

interface Frame {
  readonly id: string
  readonly edges: readonly string[]
  at: number
}

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const buildAdjacency = (
  ids: readonly string[],
  edges: readonly { readonly from: string; readonly to: string }[],
): Map<string, string[]> => {
  const adj = new Map(ids.map((id) => [id, [] as string[]]))

  for (const edge of edges) {
    adj.get(edge.from)?.push(edge.to)
  }

  for (const targets of adj.values()) {
    targets.sort(compareIds)
  }

  return adj
}

const openNode = (id: string, state: TarjanState): void => {
  state.index.set(id, state.counter)
  state.low.set(id, state.counter)
  state.counter += 1
  state.stack.push(id)
  state.onStack.add(id)
}

const popComponent = (id: string, state: TarjanState): void => {
  const scc: string[] = []

  for (;;) {
    const member = state.stack.pop()

    if (member === undefined) {
      break
    }

    state.onStack.delete(member)
    scc.push(member)

    if (member === id) {
      break
    }
  }

  state.sccs.push(scc.toSorted(compareIds))
}

const stepEdge = (
  input: { frame: Frame; next: string; work: Frame[] },
  state: TarjanState,
): void => {
  const { frame, next, work } = input

  if (!state.index.has(next)) {
    openNode(next, state)
    work.push({ id: next, edges: state.adj.get(next) ?? [], at: 0 })

    return
  }

  if (state.onStack.has(next)) {
    state.low.set(frame.id, Math.min(state.low.get(frame.id) ?? 0, state.index.get(next) ?? 0))
  }
}

const finishFrame = (work: Frame[], state: TarjanState): void => {
  const frame = work.pop()

  if (frame === undefined) {
    return
  }

  const parent = work.at(-1)

  if (parent !== undefined) {
    state.low.set(parent.id, Math.min(state.low.get(parent.id) ?? 0, state.low.get(frame.id) ?? 0))
  }

  if (state.low.get(frame.id) === state.index.get(frame.id)) {
    popComponent(frame.id, state)
  }
}

const advance = (work: Frame[], state: TarjanState): void => {
  const frame = work.at(-1)

  if (frame === undefined) {
    return
  }

  const next = frame.edges[frame.at]

  if (next === undefined) {
    finishFrame(work, state)

    return
  }

  frame.at += 1
  stepEdge({ frame, next, work }, state)
}

const runTarjan = (adj: ReadonlyMap<string, string[]>): string[][] => {
  const state: TarjanState = {
    adj,
    index: new Map(),
    low: new Map(),
    onStack: new Set(),
    stack: [],
    sccs: [],
    counter: 0,
  }

  for (const root of [...adj.keys()].toSorted(compareIds)) {
    if (state.index.has(root)) {
      continue
    }

    openNode(root, state)
    const work: Frame[] = [{ id: root, edges: adj.get(root) ?? [], at: 0 }]

    while (work.length > 0) {
      advance(work, state)
    }
  }

  return state.sccs
}

/** Iterative Tarjan: deterministic order, no recursion-depth dependence. */
export const tarjanSccs = (
  ids: readonly string[],
  edges: readonly { readonly from: string; readonly to: string }[],
): string[][] => runTarjan(buildAdjacency(ids, edges))

export interface LoopClassification {
  /** Nontrivial strongly connected components. */
  readonly cycles: string[][]
  /** Wires that carry a loop budget: both endpoints in one cycle (or a self wire)
   *  and the source output is declared `when: "blocking"`. */
  readonly loopWireIds: ReadonlySet<string>
  /** Graph-global `<nodeId>.<portId>` set of inputs declared `loop: true`. */
  readonly loopInputs: ReadonlySet<string>
  /** First live wire that feeds each `<nodeId>.<portId>` input. */
  readonly inbound: ReadonlyMap<string, GraphWire>
  readonly liveWires: readonly GraphWire[]
  readonly nodeById: ReadonlyMap<string, GraphNode>
}

const outputOf = (ports: PortsResolution | undefined, portId: string): Port | undefined =>
  ports?.outputs.find((port) => port.id === portId)

export const liveWiresOf = (
  nodeById: ReadonlyMap<string, GraphNode>,
  wires: readonly GraphWire[],
  portsOf: (nodeId: string) => PortsResolution | undefined,
): GraphWire[] =>
  wires.filter((wire) => {
    const from = portsOf(wire.from.node)
    const to = portsOf(wire.to.node)

    if (from?.ported !== true || to?.ported !== true) {
      return false
    }

    return (
      nodeById.has(wire.from.node) &&
      nodeById.has(wire.to.node) &&
      from.outputs.some((port) => port.id === wire.from.port) &&
      to.inputs.some((port) => port.id === wire.to.port)
    )
  })

const sccIndexOf = (sccs: readonly string[][]): Map<string, number> => {
  const sccOf = new Map<string, number>()

  for (const [i, scc] of sccs.entries()) {
    for (const id of scc) {
      sccOf.set(id, i)
    }
  }

  return sccOf
}

const loopWireIdsOf = (input: {
  liveWires: readonly GraphWire[]
  sccs: readonly string[][]
  sccOf: ReadonlyMap<string, number>
  selfWired: ReadonlySet<string>
  portsOf: (nodeId: string) => PortsResolution | undefined
}): Set<string> => {
  const { liveWires, sccs, sccOf, selfWired, portsOf } = input
  const loopWireIds = new Set<string>()

  for (const wire of liveWires) {
    const component = sccOf.get(wire.from.node)

    if (component === undefined || component !== sccOf.get(wire.to.node)) {
      continue
    }

    const nontrivial = (sccs[component]?.length ?? 0) > 1

    if (!nontrivial && !selfWired.has(wire.from.node)) {
      continue
    }

    if (outputOf(portsOf(wire.from.node), wire.from.port)?.when === "blocking") {
      loopWireIds.add(wire.id)
    }
  }

  return loopWireIds
}

const loopInputsOf = (
  nodes: readonly GraphNode[],
  portsOf: (nodeId: string) => PortsResolution | undefined,
): Set<string> => {
  const loopInputs = new Set<string>()

  for (const node of nodes) {
    for (const input of portsOf(node.id)?.inputs ?? []) {
      if (input.loop === true) {
        loopInputs.add(`${node.id}.${input.id}`)
      }
    }
  }

  return loopInputs
}

const inboundOf = (liveWires: readonly GraphWire[]): Map<string, GraphWire> => {
  const inbound = new Map<string, GraphWire>()

  for (const wire of liveWires) {
    const key = `${wire.to.node}.${wire.to.port}`

    if (!inbound.has(key)) {
      inbound.set(key, wire)
    }
  }

  return inbound
}

export const classifyLoops = (
  nodes: readonly GraphNode[],
  wires: readonly GraphWire[],
  portsOf: (nodeId: string) => PortsResolution | undefined,
): LoopClassification => {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const))
  const liveWires = liveWiresOf(nodeById, wires, portsOf)

  const sccs = tarjanSccs(
    [...nodeById.keys()],
    liveWires.map((wire) => ({ from: wire.from.node, to: wire.to.node })),
  )

  const sccOf = sccIndexOf(sccs)

  const selfWired = new Set(
    liveWires.filter((wire) => wire.from.node === wire.to.node).map((wire) => wire.from.node),
  )

  return {
    cycles: sccs.filter((scc) => scc.length > 1 || selfWired.has(scc[0] ?? "")),
    loopWireIds: loopWireIdsOf({ liveWires, sccs, sccOf, selfWired, portsOf }),
    loopInputs: loopInputsOf(nodes, portsOf),
    inbound: inboundOf(liveWires),
    liveWires,
    nodeById,
  }
}
