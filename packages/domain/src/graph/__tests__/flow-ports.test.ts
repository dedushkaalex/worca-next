import { assert, describe, it } from "@effect/vitest"
import type { GraphNode } from "@worca-next/contracts"
import { flowPorts } from "../flow-ports.ts"

/** The legacy oracle port table frozen in
 *  `packages/parity/scripts/graph-differential-fixtures.mjs` (`BASE_PORTS`,
 *  `gateInputs`, and the V12 gate row): the validator's port-dependent rules
 *  (V5/V8/V9/V12/V13) are parity-tested against it, so the shared resolver must
 *  reproduce these exact declarations. */
const andNode: GraphNode = { id: "n_and", kind: "and", config: { arity: 2 }, x: 0, y: 0 }
const task: GraphNode = { id: "n_task", kind: "task", x: 0, y: 0 }
const end: GraphNode = { id: "n_end", kind: "end", x: 200, y: 0 }

describe("flowPorts (legacy-oracle parity)", () => {
  it("task: out 'task' md", () => {
    assert.deepStrictEqual(flowPorts(task), {
      known: true,
      ported: true,
      inputs: [],
      outputs: [{ id: "task", type: "md" }],
    })
  })

  it("end: required md 'result' input", () => {
    assert.deepStrictEqual(flowPorts(end), {
      known: true,
      ported: true,
      inputs: [{ id: "result", type: "md", required: true }],
      outputs: [],
    })
  })

  it("and: in1..inN md + void 'out' (oracle gate row)", () => {
    assert.deepStrictEqual(flowPorts(andNode), {
      known: true,
      ported: true,
      inputs: [
        { id: "in1", type: "md", required: true },
        { id: "in2", type: "md", required: true },
      ],
      outputs: [{ id: "out", type: "void", when: "always" }],
      meta: { verdict: false },
    })
  })

  it("or publishes 'any' and combine 'md' (legacy per-kind outputs)", () => {
    const orNode: GraphNode = { id: "n_or", kind: "or", config: { arity: 3 }, x: 0, y: 0 }
    const combine: GraphNode = { id: "n_c", kind: "combine", config: { arity: 2 }, x: 0, y: 0 }

    assert.deepStrictEqual(flowPorts(orNode)?.outputs, [{ id: "out", type: "any", when: "always" }])
    assert.deepStrictEqual(
      flowPorts(orNode)?.inputs.map((port) => port.id),
      ["in1", "in2", "in3"],
    )
    assert.deepStrictEqual(flowPorts(combine)?.outputs, [{ id: "out", type: "md", when: "always" }])
  })

  it("an invalid/missing arity still resolves two inputs so V12 can report it", () => {
    const invalid: GraphNode = { id: "n_and", kind: "and", config: { arity: 99 }, x: 0, y: 0 }

    assert.strictEqual(flowPorts(invalid)?.inputs.length, 2)
    assert.strictEqual(flowPorts({ ...invalid, config: undefined })?.inputs.length, 2)
  })

  it("keyed/unknown kinds are registry-owned (undefined)", () => {
    const agent: GraphNode = { id: "n_a", kind: "agent", key: "planner", x: 0, y: 0 }

    assert.isUndefined(flowPorts(agent))
  })
})
