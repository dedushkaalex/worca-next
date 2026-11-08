import { describe, expect, it } from "vitest"
import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { sourceTypeOf, wireSourceType, type SourceTypeContext } from "../type-resolution.ts"
import type { PortsResolution } from "../types.ts"

const out = (id: string, type: PortType): Port => ({ id, type })

const inPort = (id: string, type: PortType): Port => ({ id, type })

const node = (id: string, kind: GraphNode["kind"]): GraphNode => ({ id, kind, x: 0, y: 0 })

const link = (input: {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly fromPort?: string
  readonly toPort?: string
}): GraphWire => ({
  id: input.id,
  from: { node: input.from, port: input.fromPort ?? "out" },
  to: { node: input.to, port: input.toPort ?? "in1" },
})

const spec = (inputs: readonly Port[], outputs: readonly Port[]): PortsResolution => ({
  known: true,
  ported: true,
  inputs,
  outputs,
})

const context = (input: {
  readonly nodes: readonly GraphNode[]
  readonly wires: readonly GraphWire[]
  readonly table: Readonly<Record<string, PortsResolution>>
}): SourceTypeContext => ({
  nodesById: new Map(input.nodes.map((entry) => [entry.id, entry] as const)),
  portsOf: (id) => input.table[id],
  wires: input.wires,
})

const orPorts = (): PortsResolution => spec([], [out("out", "any")])

describe("sourceTypeOf", () => {
  it("returns the declared type of a non-any output", () => {
    const source = node("n_src", "agent")
    const ctx = context({ nodes: [source], wires: [], table: {} })

    expect(sourceTypeOf(ctx, source, out("out", "md"))).toBe("md")
  })

  it("keeps a declared any on a non-or source (baseline compares it in V8)", () => {
    const source = node("n_src", "agent")
    const ctx = context({ nodes: [source], wires: [], table: {} })

    expect(sourceTypeOf(ctx, source, out("out", "any"))).toBe("any")
  })

  it("resolves an or through its inbound wires in inK order", () => {
    const orNode = node("n_or", "or")
    const wires = [
      link({ id: "w2", from: "n_js", to: "n_or", toPort: "in2" }),
      link({ id: "w1", from: "n_md", to: "n_or", toPort: "in1" }),
    ]
    const ctx = context({
      nodes: [orNode, node("n_md", "agent"), node("n_js", "agent")],
      wires,
      table: {
        n_or: orPorts(),
        n_md: spec([], [out("out", "md")]),
        n_js: spec([], [out("out", "json")]),
      },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBe("md")
  })

  it("walks chained ors through an any-typed or output", () => {
    const orNode = node("n_or2", "or")
    const wires = [
      link({ id: "w1", from: "n_md", to: "n_or1", toPort: "in1" }),
      link({ id: "w2", from: "n_or1", to: "n_or2", toPort: "in1" }),
    ]
    const ctx = context({
      nodes: [node("n_md", "agent"), node("n_or1", "or"), orNode],
      wires,
      table: { n_md: spec([], [out("out", "md")]), n_or1: orPorts(), n_or2: orPorts() },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBe("md")
  })

  it("skips an unresolvable inbound and uses the next one", () => {
    const orNode = node("n_or", "or")
    const wires = [
      link({ id: "w1", from: "n_any", to: "n_or", toPort: "in1" }),
      link({ id: "w2", from: "n_json", to: "n_or", toPort: "in2" }),
    ]
    const ctx = context({
      nodes: [node("n_any", "agent"), node("n_json", "agent"), orNode],
      wires,
      table: {
        n_any: spec([], [out("out", "any")]),
        n_json: spec([], [out("out", "json")]),
        n_or: orPorts(),
      },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBe("json")
  })

  it("returns undefined for an or with no inbound wires", () => {
    const orNode = node("n_or", "or")
    const ctx = context({ nodes: [orNode], wires: [], table: { n_or: orPorts() } })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBeUndefined()
  })

  it("guards an or-to-or cycle instead of recursing forever", () => {
    const orNode = node("n_or1", "or")
    const wires = [
      link({ id: "w1", from: "n_or1", to: "n_or2", toPort: "in1" }),
      link({ id: "w2", from: "n_or2", to: "n_or1", toPort: "in1" }),
    ]
    const ctx = context({
      nodes: [orNode, node("n_or2", "or")],
      wires,
      table: { n_or1: orPorts(), n_or2: orPorts() },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBeUndefined()
  })

  it("breaks an inbound tie by wire id after the inK order", () => {
    const orNode = node("n_or", "or")
    const wires = [
      link({ id: "w_b", from: "n_md", to: "n_or", toPort: "in1" }),
      link({ id: "w_a", from: "n_json", to: "n_or", toPort: "in1" }),
    ]
    const ctx = context({
      nodes: [orNode, node("n_md", "agent"), node("n_json", "agent")],
      wires,
      table: {
        n_or: spec([inPort("in1", "any")], [out("out", "any")]),
        n_md: spec([], [out("out", "md")]),
        n_json: spec([], [out("out", "json")]),
      },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBe("json")
  })

  it("resolves a sibling inbound when the or chain cycles back into itself", () => {
    const orNode = node("n_or1", "or")
    const wires = [
      link({ id: "w1", from: "n_or2", to: "n_or1", toPort: "in1" }),
      link({ id: "w2", from: "n_or1", to: "n_or2", toPort: "in1" }),
      link({ id: "w3", from: "n_md", to: "n_or1", toPort: "in2" }),
    ]
    const ctx = context({
      nodes: [orNode, node("n_or2", "or"), node("n_md", "agent")],
      wires,
      table: {
        n_or1: spec([inPort("in1", "any"), inPort("in2", "any")], [out("out", "any")]),
        n_or2: spec([inPort("in1", "any")], [out("out", "any")]),
        n_md: spec([], [out("out", "md")]),
      },
    })

    expect(sourceTypeOf(ctx, orNode, out("out", "any"))).toBe("md")
  })
})

describe("wireSourceType", () => {
  it("resolves a wire's source type", () => {
    const wire = link({ id: "w1", from: "n_src", to: "n_end" })
    const ctx = context({
      nodes: [node("n_src", "agent")],
      wires: [wire],
      table: { n_src: spec([], [out("out", "md")]) },
    })

    expect(wireSourceType(ctx, wire)).toBe("md")
  })

  it("is undefined for a dangling source or an undeclared output", () => {
    const dangling = link({ id: "w1", from: "n_missing", to: "n_end" })
    const undeclared = link({ id: "w2", from: "n_src", to: "n_end", fromPort: "nope" })
    const ctx = context({
      nodes: [node("n_src", "agent")],
      wires: [dangling, undeclared],
      table: { n_src: spec([], [out("out", "md")]) },
    })

    expect(wireSourceType(ctx, dangling)).toBeUndefined()
    expect(wireSourceType(ctx, undeclared)).toBeUndefined()
  })

  it("resolves a wire out of an or through its inbound source", () => {
    const wire = link({ id: "w1", from: "n_or", to: "n_sink" })
    const ctx = context({
      nodes: [node("n_or", "or"), node("n_src", "agent")],
      wires: [link({ id: "w2", from: "n_src", to: "n_or", toPort: "in1" }), wire],
      table: { n_or: orPorts(), n_src: spec([], [out("out", "md")]) },
    })

    expect(wireSourceType(ctx, wire)).toBe("md")
  })
})
