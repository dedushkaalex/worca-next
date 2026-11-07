import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { describe, expect, it } from "vitest"
import { classifyLoops, tarjanSccs } from "../loops.ts"
import type { PortsResolution } from "../types.ts"

const node = (id: string): GraphNode => ({ id, kind: "agent", key: id, x: 0, y: 0 })
const wire = (input: {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly fromPort?: string
  readonly toPort?: string
}): GraphWire => ({
  id: input.id,
  from: { node: input.from, port: input.fromPort ?? "out" },
  to: { node: input.to, port: input.toPort ?? "in" },
})

const ports = (
  input: {
    readonly outputWhen?: "always" | "blocking"
    readonly outputId?: string
  } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: [{ id: "in", type: "md", required: false }],
  outputs: [{ id: input.outputId ?? "out", type: "md", when: input.outputWhen }],
  meta: {},
})

describe("tarjanSccs", () => {
  it("finds one SCC for a mutual pair and singles for an acyclic chain", () => {
    expect(
      tarjanSccs(
        ["a", "b", "c"],
        [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
        ],
      ),
    ).toEqual([["a", "b"], ["c"]])
    expect(tarjanSccs(["a", "b"], [{ from: "a", to: "b" }])).toEqual([["b"], ["a"]])
  })
})

describe("classifyLoops", () => {
  it("marks a blocking self-wire as a loop and includes the singleton cycle", () => {
    const nodes = [node("n_a")]
    const wires = [wire({ id: "w1", from: "n_a", to: "n_a", fromPort: "out", toPort: "in" })]
    const loops = classifyLoops(nodes, wires, () => ports({ outputWhen: "blocking" }))

    expect(loops.cycles).toEqual([["n_a"]])
    expect([...loops.loopWireIds]).toEqual(["w1"])
  })

  it("keeps a non-blocking self-wire in cycles but does not budget it", () => {
    const loops = classifyLoops([node("n_a")], [wire({ id: "w1", from: "n_a", to: "n_a" })], () =>
      ports({ outputWhen: "always" }),
    )

    expect(loops.cycles).toEqual([["n_a"]])
    expect(loops.loopWireIds.size).toBe(0)
  })

  it("does not treat a wire to an undeclared port as live (baseline V5 owns it)", () => {
    const nodes = [node("n_a"), node("n_b")]
    const loops = classifyLoops(
      nodes,
      [wire({ id: "w1", from: "n_a", to: "n_b", fromPort: "out", toPort: "nope" })],
      () => ports(),
    )

    expect(loops.liveWires).toEqual([])
    expect(loops.cycles).toEqual([])
  })

  it("collects loop inputs and the first inbound wire per input", () => {
    const nodes = [node("n_a"), node("n_b")]
    const loops = classifyLoops(nodes, [wire({ id: "w1", from: "n_a", to: "n_b" })], (id) =>
      id === "n_a"
        ? ports()
        : { ...ports(), inputs: [{ id: "in", type: "md", required: true, loop: true }] },
    )

    expect([...loops.loopInputs]).toEqual(["n_b.in"])
    expect(loops.inbound.get("n_b.in")?.id).toBe("w1")
  })
})
