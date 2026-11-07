import { describe, expect, it } from "vitest"
import type { GraphWire, Port } from "@worca-next/contracts"
import { checkCycleBudgets, checkLoopEntry } from "../cycles-rules.ts"
import { addIssue, type AddIssue } from "../rules.ts"
import type { Issue, PortsResolution } from "../types.ts"

const wire = (id: string, from: string, to: string): GraphWire => ({
  id,
  from: { node: from, port: "out" },
  to: { node: to, port: "in" },
})

const inboundOf = (wires: readonly GraphWire[]): ReadonlyMap<string, GraphWire> => {
  const inbound = new Map<string, GraphWire>()

  for (const entry of wires) {
    const key = `${entry.to.node}.${entry.to.port}`

    if (!inbound.has(key)) {
      inbound.set(key, entry)
    }
  }

  return inbound
}

const ports = (inputs: readonly Port[]): PortsResolution => ({
  known: true,
  ported: true,
  inputs,
  outputs: [],
})

const required = (id: string): Port => ({ id, type: "md", required: true })

const portsOf =
  (table: Record<string, readonly Port[]>): ((id: string) => PortsResolution | undefined) =>
  (id) => {
    const inputs = table[id]

    return inputs === undefined ? undefined : ports(inputs)
  }

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

describe("checkCycleBudgets", () => {
  it("V10 reports a cycle whose wires carry no loop budget", () => {
    const liveWires = [wire("w_ab", "n_a", "n_b"), wire("w_ba", "n_b", "n_a")]
    const issues = collect((add) => {
      checkCycleBudgets(
        { cycles: [["n_a", "n_b"]], liveWires, loopWireIds: new Set<string>() },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V10",
        message: "cycle without a blocking-source edge: n_a, n_b (wires w_ab, w_ba)",
      },
    ])
  })

  it("is clean when the cycle crosses a budgeted loop wire", () => {
    const liveWires = [wire("w_ab", "n_a", "n_b"), wire("w_ba", "n_b", "n_a")]
    const issues = collect((add) => {
      checkCycleBudgets(
        { cycles: [["n_a", "n_b"]], liveWires, loopWireIds: new Set(["w_ba"]) },
        add,
      )
    })

    expect(issues).toEqual([])
  })

  it("V10 reports an unbudgeted inner cycle inside a larger SCC", () => {
    const liveWires = [
      wire("w_ab", "n_a", "n_b"),
      wire("w_ba", "n_b", "n_a"),
      wire("w_bc", "n_b", "n_c"),
      wire("w_cb", "n_c", "n_b"),
    ]
    const issues = collect((add) => {
      checkCycleBudgets(
        {
          cycles: [["n_a", "n_b", "n_c"]],
          liveWires,
          loopWireIds: new Set(["w_ab", "w_ba"]),
        },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V10",
        message: "cycle without a blocking-source edge: n_b, n_c (wires w_bc, w_cb)",
      },
    ])
  })
})

describe("checkLoopEntry", () => {
  it("V11 reports a cycle where every member waits on an input from inside", () => {
    const liveWires = [wire("w_ab", "n_a", "n_b"), wire("w_ba", "n_b", "n_a")]
    const issues = collect((add) => {
      checkLoopEntry(
        {
          cycles: [["n_a", "n_b"]],
          portsOf: portsOf({ n_a: [required("in")], n_b: [required("in")] }),
          loopInputs: new Set<string>(),
          inbound: inboundOf(liveWires),
        },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V11",
        message:
          "deadlock: no node in cycle n_a, n_b can start — every member's required inputs come from inside the cycle",
      },
    ])
  })

  it("is clean when a member's required input is fed from outside the cycle", () => {
    const back = { ...wire("w_ba", "n_b", "n_a"), to: { node: "n_a", port: "back" } }
    const liveWires = [wire("w_xa", "n_x", "n_a"), wire("w_ab", "n_a", "n_b"), back]
    const issues = collect((add) => {
      checkLoopEntry(
        {
          cycles: [["n_a", "n_b"]],
          portsOf: portsOf({
            n_a: [required("in"), { id: "back", type: "md" }],
            n_b: [required("in")],
          }),
          loopInputs: new Set<string>(),
          inbound: inboundOf(liveWires),
        },
        add,
      )
    })

    expect(issues).toEqual([])
  })
})
