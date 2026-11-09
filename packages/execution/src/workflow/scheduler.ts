/* eslint-disable max-statements, complexity, max-depth, max-params -- the scheduler is one compact state machine over the frozen graph; splitting it would scatter the readiness invariants. */
import type { GraphNode, GraphTemplate, GraphWire, Port } from "@worca-next/contracts"
import type { PortsFn, PortsResolution } from "@worca-next/domain"

/** M2.0 executor scheduler state (acyclic only; loops are T5.5d). One entry per
 *  graph node plus the delivery state of every wire. `task` is the start node. */
export type NodeState = "pending" | "running" | "done" | "failed" | "skipped"
export type EdgeState = "waiting" | "delivered" | "not-fired"

export interface NodeExec {
  readonly node: GraphNode
  readonly ports: PortsResolution | undefined
  state: NodeState
  /** Output ports that fired (with the absolute path of their artifact). */
  readonly fired: Map<string, string>
  /** Parsed structured outcome of an agent node (edge routing). */
  outcome: string | undefined
  /** Verdict blocking flag (`when: blocking|clean`). */
  blocking: boolean
}

export interface GraphRunState {
  readonly nodes: Map<string, NodeExec>
  readonly edges: Map<string, EdgeState>
}

export interface SchedulerPlan {
  readonly graph: GraphTemplate
  readonly order: ReadonlyArray<GraphNode>
  readonly incoming: ReadonlyMap<string, ReadonlyArray<GraphWire>>
  readonly outgoing: ReadonlyMap<string, ReadonlyArray<GraphWire>>
}

const compareIds = (left: { readonly id: string }, right: { readonly id: string }): number =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0

/** Deterministic topological order (min node id breaks ties); a cycle is a
 *  typed `left` (the M2.0 executor refuses loop graphs). */
export const planOf = (
  graph: GraphTemplate,
): { readonly plan?: SchedulerPlan; readonly cycle?: ReadonlyArray<string> } => {
  const byId = new Map<string, GraphNode>(graph.nodes.map((node) => [node.id, node] as const))

  const incoming = new Map<string, GraphWire[]>()
  const outgoing = new Map<string, GraphWire[]>()

  for (const wire of graph.wires) {
    if (!byId.has(wire.from.node) || !byId.has(wire.to.node)) {
      continue
    }

    outgoing.set(wire.from.node, [...(outgoing.get(wire.from.node) ?? []), wire])
    incoming.set(wire.to.node, [...(incoming.get(wire.to.node) ?? []), wire])
  }

  // Kahn on wire dependencies, always taking the smallest ready id.
  const indegree = new Map<string, number>(graph.nodes.map((node) => [node.id, 0] as const))

  for (const wire of graph.wires) {
    if (byId.has(wire.from.node) && byId.has(wire.to.node)) {
      indegree.set(wire.to.node, (indegree.get(wire.to.node) ?? 0) + 1)
    }
  }

  const ready = graph.nodes
    .filter((node) => (indegree.get(node.id) ?? 0) === 0)
    .toSorted(compareIds)

  const order: GraphNode[] = []

  while (ready.length > 0) {
    const [node] = ready.splice(0, 1)

    if (node === undefined) {
      break
    }

    order.push(node)

    for (const wire of outgoing.get(node.id) ?? []) {
      const next = (indegree.get(wire.to.node) ?? 1) - 1
      indegree.set(wire.to.node, next)

      if (next === 0) {
        const target = byId.get(wire.to.node)

        if (target !== undefined) {
          ready.push(target)
          ready.sort(compareIds)
        }
      }
    }
  }

  if (order.length !== graph.nodes.length) {
    const cyclic = graph.nodes.filter((node) => !order.includes(node)).map((node) => node.id)

    return { cycle: cyclic }
  }

  return {
    plan: {
      graph,
      order,
      incoming,
      outgoing,
    },
  }
}

export const initialRunState = (plan: SchedulerPlan, portsFn: PortsFn): GraphRunState => ({
  nodes: new Map(
    plan.order.map((node) => [
      node.id,
      {
        node,
        ports: portsFn(node.id) ?? undefined,
        state: "pending",
        fired: new Map<string, string>(),
        outcome: undefined,
        blocking: false,
      },
    ]),
  ),
  edges: new Map(plan.graph.wires.map((wire) => [wire.id, "waiting"])),
})

export const isFlowKind = (kind: string): boolean =>
  kind === "task" || kind === "end" || kind === "and" || kind === "or" || kind === "combine"

export const incomingOf = (plan: SchedulerPlan, nodeId: string): ReadonlyArray<GraphWire> =>
  plan.incoming.get(nodeId) ?? []

export const outgoingOf = (plan: SchedulerPlan, nodeId: string): ReadonlyArray<GraphWire> =>
  plan.outgoing.get(nodeId) ?? []

const wireSettled = (state: GraphRunState, wire: GraphWire): boolean =>
  state.edges.get(wire.id) !== "waiting"

const inputDelivered = (state: GraphRunState, wire: GraphWire): boolean =>
  state.edges.get(wire.id) === "delivered"

/** Deliver one output port: every outgoing wire from it becomes delivered unless
 *  its `config.outcome` does not match the node's parsed outcome. Wires from
 *  unfired ports become `not-fired`, which settles them for downstream gates. */
export const firePorts = (
  plan: SchedulerPlan,
  state: GraphRunState,
  nodeId: string,
  firedPorts: ReadonlyArray<string>,
  outcome?: string,
): void => {
  for (const wire of outgoingOf(plan, nodeId)) {
    if (state.edges.get(wire.id) !== "waiting") {
      continue
    }

    if (!firedPorts.includes(wire.from.port)) {
      state.edges.set(wire.id, "not-fired")
      continue
    }

    const wanted = wire.config?.["outcome"]
    const matches = typeof wanted !== "string" || wanted === outcome

    state.edges.set(wire.id, matches ? "delivered" : "not-fired")
  }
}

/** Mark a node skipped and settle its outgoing wires as `not-fired`. */
export const skipNode = (plan: SchedulerPlan, state: GraphRunState, nodeId: string): void => {
  const exec = state.nodes.get(nodeId)

  if (exec === undefined || exec.state !== "pending") {
    return
  }

  exec.state = "skipped"
  firePorts(plan, state, nodeId, [])
}

const inputWiresFor = (plan: SchedulerPlan, node: GraphNode, portId: string): GraphWire[] =>
  incomingOf(plan, node.id).filter((wire) => wire.to.port === portId)

const requiredInputs = (exec: NodeExec): ReadonlyArray<Port> =>
  (exec.ports?.inputs ?? []).filter((port) => port.required === true)

/** All incoming wires of a node are settled (delivered or not-fired). */
export const inputsSettled = (
  plan: SchedulerPlan,
  state: GraphRunState,
  node: GraphNode,
): boolean => incomingOf(plan, node.id).every((wire) => wireSettled(state, wire))

const deliveredTo = (
  plan: SchedulerPlan,
  state: GraphRunState,
  node: GraphNode,
  portId: string,
): boolean => inputWiresFor(plan, node, portId).some((wire) => inputDelivered(state, wire))

/** Flow nodes are inline: settle `task` (wave 0), `end`, `and`, `or`, `combine`
 *  in launch order. Returns the node ids that changed and whether an end fired. */
export const settleFlow = (
  plan: SchedulerPlan,
  state: GraphRunState,
): { readonly changed: ReadonlyArray<string>; readonly ended: boolean } => {
  const changed: string[] = []
  let ended = false

  for (const node of plan.order) {
    const exec = state.nodes.get(node.id)

    if (exec === undefined || exec.state !== "pending") {
      continue
    }

    if (node.kind === "task") {
      exec.state = "done"
      exec.fired.set("task", "")
      changed.push(node.id)
      firePorts(plan, state, node.id, ["task"])
      continue
    }

    if (node.kind === "end") {
      if (!inputsSettled(plan, state, node)) {
        continue
      }

      if (deliveredTo(plan, state, node, "result")) {
        exec.state = "done"
        ended = true
      } else {
        exec.state = "skipped"
      }

      changed.push(node.id)
      continue
    }

    if (node.kind !== "and" && node.kind !== "or" && node.kind !== "combine") {
      continue
    }

    if (!inputsSettled(plan, state, node)) {
      continue
    }

    const delivered = inputWiresFor(plan, node, "in").length
    const anyDelivered = incomingOf(plan, node.id).some((wire) => inputDelivered(state, wire))
    const allDelivered = incomingOf(plan, node.id).every((wire) => inputDelivered(state, wire))
    const shouldFire = node.kind === "or" ? anyDelivered : allDelivered

    if (shouldFire) {
      exec.state = "done"
      exec.fired.set("out", "")
      changed.push(node.id)
      firePorts(plan, state, node.id, ["out"], exec.outcome)

      if (node.kind === "or") {
        // Only the first delivered input fires an `or`; the rest are not-fired.
        for (const wire of incomingOf(plan, node.id)) {
          if (state.edges.get(wire.id) === "waiting") {
            state.edges.set(wire.id, inputDelivered(state, wire) ? "delivered" : "not-fired")
          }
        }
      }

      continue
    }

    if (node.kind !== "or" && !allDelivered) {
      // A settled non-delivered input on and/combine skips the gate.
      exec.state = "skipped"
      changed.push(node.id)
      firePorts(plan, state, node.id, [])
      continue
    }

    if (node.kind === "or" && !anyDelivered && delivered === 0) {
      exec.state = "skipped"
      changed.push(node.id)
      firePorts(plan, state, node.id, [])
    }
  }

  return { changed, ended }
}

export interface ReadyAgent {
  readonly node: GraphNode
  readonly exec: NodeExec
}

/** Agent nodes whose inputs are all settled and whose required inputs are all
 *  delivered; a required input that settled as not-fired skips the node. */
export const readyAgents = (
  plan: SchedulerPlan,
  state: GraphRunState,
): ReadonlyArray<ReadyAgent> => {
  const ready: ReadyAgent[] = []

  for (const node of plan.order) {
    if (node.kind !== "agent") {
      continue
    }

    const exec = state.nodes.get(node.id)

    if (exec === undefined || exec.state !== "pending" || !inputsSettled(plan, state, node)) {
      continue
    }

    const missing = requiredInputs(exec).filter((port) => !deliveredTo(plan, state, node, port.id))

    if (missing.length > 0) {
      skipNode(plan, state, node.id)
      continue
    }

    ready.push({ node, exec })
  }

  return ready
}

export const hasEnded = (plan: SchedulerPlan, state: GraphRunState): boolean =>
  plan.order.some((node) => node.kind === "end" && state.nodes.get(node.id)?.state === "done")

export const pendingNodes = (plan: SchedulerPlan, state: GraphRunState): ReadonlyArray<GraphNode> =>
  plan.order.filter((node) => state.nodes.get(node.id)?.state === "pending")

/** Quiescence: nothing running, nothing ready, no end — M2.0 terminal failure. */
export const isQuiescent = (plan: SchedulerPlan, state: GraphRunState): boolean =>
  !hasEnded(plan, state) &&
  pendingNodes(plan, state).every((node) => !isFlowKind(node.kind) && node.kind !== "agent") &&
  readyAgents(plan, state).length === 0
