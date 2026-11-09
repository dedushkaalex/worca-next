/* eslint-disable max-nested-callbacks, no-non-null-assertion, no-useless-undefined, no-unsafe-type-assertion -- scheduler fixtures assert state transitions directly, where the node is known to exist. */
import type { GraphTemplate, Port } from "@worca-next/contracts"
import { flowPorts, type PortsFn } from "@worca-next/domain"
import { describe, expect, it } from "vitest"
import {
  firePorts,
  hasEnded,
  initialRunState,
  planOf,
  readyAgents,
  settleFlow,
} from "../workflow/scheduler.ts"

const port = (id: string, type: Port["type"] = "md", required = false): Port => ({
  id,
  type,
  ...(required ? { required: true } : {}),
})

const task = { id: "n_task", kind: "task" as const, x: 0, y: 0 }
const end = { id: "n_end", kind: "end" as const, x: 100, y: 0 }
const agent = (id: string, key: string) => ({ id, kind: "agent" as const, key, x: 50, y: 0 })
const wire = (id: string, from: [string, string], to: [string, string]) => ({
  id,
  from: { node: from[0], port: from[1] },
  to: { node: to[0], port: to[1] },
})

const linear: GraphTemplate = {
  version: 2,
  nodes: [task, agent("n_planner", "planner"), agent("n_impl", "implementer"), end],
  wires: [
    wire("w1", ["n_task", "task"], ["n_planner", "task"]),
    wire("w2", ["n_planner", "plan"], ["n_impl", "plan"]),
    wire("w3", ["n_impl", "result"], ["n_end", "result"]),
  ],
}

const ports: PortsFn = (nodeId) => {
  const node = linear.nodes.find((candidate) => candidate.id === nodeId)

  if (node === undefined) {
    return undefined
  }

  if (node.kind === "agent") {
    return node.key === "planner"
      ? { known: true, ported: true, inputs: [port("task", "md", true)], outputs: [port("plan")] }
      : { known: true, ported: true, inputs: [port("plan", "md", true)], outputs: [port("result")] }
  }

  return flowPorts(node)
}

const plan = () => {
  const planned = planOf(linear)

  expect(planned.plan).toBeDefined()

  return planned.plan as NonNullable<typeof planned.plan>
}

describe("scheduler plan", () => {
  it("orders nodes deterministically (min id tie-break)", () => {
    expect(plan().order.map((node) => node.id)).toStrictEqual([
      "n_task",
      "n_planner",
      "n_impl",
      "n_end",
    ])
  })

  it("refuses cyclic graphs", () => {
    const cyclic: GraphTemplate = {
      version: 2,
      nodes: [task, agent("n_a", "planner"), agent("n_b", "implementer"), end],
      wires: [
        wire("w1", ["n_task", "task"], ["n_a", "task"]),
        wire("w2", ["n_a", "plan"], ["n_b", "plan"]),
        wire("w3", ["n_b", "result"], ["n_a", "task"]),
      ],
    }

    expect(planOf(cyclic).cycle).toStrictEqual(["n_a", "n_b"])
  })
})

describe("scheduler readiness and delivery", () => {
  it("fires task → planner → implementer → end", () => {
    const planned = plan()
    const state = initialRunState(planned, ports)

    expect(settleFlow(planned, state).changed).toStrictEqual(["n_task"])
    expect(readyAgents(planned, state).map((entry) => entry.node.id)).toStrictEqual(["n_planner"])

    const planner = state.nodes.get("n_planner")

    expect(planner).toBeDefined()
    planner!.state = "done"
    firePorts(planned, state, "n_planner", ["plan"], "success")
    expect(readyAgents(planned, state).map((entry) => entry.node.id)).toStrictEqual(["n_impl"])

    const impl = state.nodes.get("n_impl")

    impl!.state = "done"
    firePorts(planned, state, "n_impl", ["result"], "success")

    expect(settleFlow(planned, state).ended).toBe(true)
    expect(hasEnded(planned, state)).toBe(true)
  })

  it("skips an agent whose required input is not delivered", () => {
    const planned = plan()
    const state = initialRunState(planned, ports)

    // The planner's upstream wire is marked not-fired: the required input is
    // unsatisfiable, so the node is skipped (branch not chosen).
    state.nodes.get("n_task")!.state = "done"
    state.edges.set("w1", "not-fired")

    expect(readyAgents(planned, state)).toStrictEqual([])
    expect(state.nodes.get("n_planner")?.state).toBe("skipped")
  })

  it("delivers only edges whose outcome matches", () => {
    const planned = plan()
    const state = initialRunState(planned, ports)

    settleFlow(planned, state)
    state.nodes.get("n_planner")!.state = "done"
    // w2 has no outcome condition; a mismatched condition would suppress it.
    firePorts(planned, state, "n_planner", ["plan"], "success")
    expect(state.edges.get("w2")).toBe("delivered")
  })

  it("or-gate fires on the first delivered input and settles the rest", () => {
    const gate = { id: "n_or", kind: "or" as const, x: 50, y: 0 }
    const graph: GraphTemplate = {
      version: 2,
      nodes: [task, agent("n_a", "planner"), agent("n_b", "implementer"), gate, end],
      wires: [
        wire("w1", ["n_task", "task"], ["n_a", "task"]),
        wire("w2", ["n_task", "task"], ["n_b", "plan"]),
        wire("w3", ["n_a", "plan"], ["n_or", "in1"]),
        wire("w4", ["n_b", "result"], ["n_or", "in2"]),
        wire("w5", ["n_or", "out"], ["n_end", "result"]),
      ],
    }
    const planned = planOf(graph).plan!
    const state = initialRunState(planned, (id) =>
      id === "n_or" ? flowPorts(gate) : flowPorts(graph.nodes.find((node) => node.id === id)!),
    )

    settleFlow(planned, state)
    // Deliver only the second input: or fires it, the first becomes not-fired.
    state.edges.set("w4", "delivered")
    state.edges.set("w3", "not-fired")
    const settled = settleFlow(planned, state)

    expect(settled.changed).toContain("n_or")
    expect(state.nodes.get("n_or")?.state).toBe("done")
    expect(state.edges.get("w5")).toBe("delivered")
  })

  it("or-gate skips when every input is not-fired", () => {
    const gate = { id: "n_or", kind: "or" as const, x: 50, y: 0 }
    const graph: GraphTemplate = {
      version: 2,
      nodes: [task, gate, end],
      wires: [
        wire("w1", ["n_task", "task"], ["n_or", "in1"]),
        wire("w2", ["n_task", "task"], ["n_end", "result"]),
      ],
    }
    const planned = planOf(graph).plan!
    const state = initialRunState(planned, (id) =>
      id === "n_or" ? flowPorts(gate) : flowPorts(graph.nodes.find((node) => node.id === id)!),
    )

    state.edges.set("w1", "not-fired")
    settleFlow(planned, state)

    expect(state.nodes.get("n_or")?.state).toBe("skipped")
  })

  it("and-gate skips when any input is not-fired", () => {
    const gate = { id: "n_and", kind: "and" as const, x: 50, y: 0 }
    const graph: GraphTemplate = {
      version: 2,
      nodes: [task, gate, end],
      wires: [
        wire("w1", ["n_task", "task"], ["n_and", "in1"]),
        wire("w2", ["n_task", "task"], ["n_end", "result"]),
      ],
    }
    const planned = planOf(graph).plan!
    const state = initialRunState(planned, (id) =>
      id === "n_and" ? flowPorts(gate) : flowPorts(graph.nodes.find((node) => node.id === id)!),
    )

    state.edges.set("w1", "not-fired")
    settleFlow(planned, state)

    expect(state.nodes.get("n_and")?.state).toBe("skipped")
  })
})
