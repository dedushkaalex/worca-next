import { describe, expect, it } from "vitest"
import type { Port, PortType } from "@worca-next/contracts"
import { validateGraph } from "../validation.ts"
import type { PortsResolution, ValidationResult } from "../types.ts"
import {
  arityIssues,
  gate,
  gateKeys,
  messages,
  node,
  portedNoMeta,
  source,
  unported,
  wire,
  codes,
  wired,
} from "./flow-fixtures.ts"

describe("checkFlowArity (V12)", () => {
  it("reports an arity outside min..max or a non-integer arity", () => {
    const issues = arityIssues({
      nodes: [node("n_and", "and", { arity: 99 }), node("n_or", "or", { arity: 2.5 })],
      entries: { n_and: gate("and", 2), n_or: gate("or", 2) },
      wiredKeys: wired("n_and.in1", "n_and.in2", "n_or.in1", "n_or.in2"),
    })

    expect(messages(issues)).toEqual([
      "and node 'n_and' needs an integer arity between 2 and 8 (got 99)",
      "or node 'n_or' needs an integer arity between 2 and 8 (got 2.5)",
    ])
    expect(codes(issues)).toEqual(["V12", "V12"])
  })

  it("accepts valid or absent arity, full wiring and non-flow kinds", () => {
    const issues = arityIssues({
      nodes: [
        node("n_and", "and", { arity: 8 }),
        node("n_or", "or"),
        node("n_task", "task", { arity: 99 }),
      ],
      entries: { n_and: gate("and", 8), n_or: gate("or", 2), n_task: source("md") },
      wiredKeys: wired(...gateKeys("n_and", 8), ...gateKeys("n_or", 2)),
    })

    expect(issues).toEqual([])
  })

  it("reports every unwired inK input", () => {
    const issues = arityIssues({
      nodes: [node("n_and", "and", { arity: 3 })],
      entries: { n_and: gate("and", 3) },
      wiredKeys: wired("n_and.in1"),
    })

    expect(issues.map((issue) => issue.portId)).toEqual(["in2", "in3"])
    expect(messages(issues)[0]).toBe(
      "and node 'n_and' has unwired input 'in2' — every inK must be wired",
    )
  })

  it("checks arity on unported nodes but leaves their inputs to V4", () => {
    const issues = arityIssues({
      nodes: [node("n_and", "and", { arity: 99 }), node("n_or", "or", { arity: 2 })],
      entries: { n_and: unported(), n_or: portedNoMeta() },
    })

    expect(codes(issues)).toEqual(["V12", "V12", "V12"])
    expect(issues[0]?.nodeId).toBe("n_and")
    expect(issues.slice(1).map((issue) => issue.nodeId)).toEqual(["n_or", "n_or"])
  })

  it("reports heterogeneous inbound types on an or", () => {
    const issues = arityIssues({
      nodes: [node("n_or", "or"), node("n_md", "task"), node("n_json", "task")],
      entries: { n_or: gate("or", 2), n_md: source("md"), n_json: source("json") },
      wiredKeys: wired("n_or.in1", "n_or.in2"),
      wires: [
        wire({ id: "w_md", from: "n_md", to: "n_or", toPort: "in1" }),
        wire({ id: "w_json", from: "n_json", to: "n_or", toPort: "in2" }),
      ],
    })

    expect(issues).toEqual([
      {
        code: "V12",
        message:
          "or node 'n_or' has heterogeneous inbound types (md, json) — every wire into an or must carry the same payload type",
        nodeId: "n_or",
        wireIds: ["w_md", "w_json"],
      },
    ])
  })

  it("counts any as a comparable inbound type (baseline parity)", () => {
    const issues = arityIssues({
      nodes: [
        node("n_or", "or"),
        node("n_md", "task"),
        node("n_md2", "task"),
        node("n_any", "task"),
      ],
      entries: {
        n_or: gate("or", 2),
        n_md: source("md"),
        n_md2: source("md"),
        n_any: source("any"),
      },
      wiredKeys: wired("n_or.in1", "n_or.in2"),
      wires: [
        wire({ id: "w1", from: "n_md", to: "n_or", toPort: "in1" }),
        wire({ id: "w2", from: "n_md2", to: "n_or", toPort: "in2" }),
        wire({ id: "w3", from: "n_any", to: "n_or", toPort: "in1" }),
        wire({ id: "w4", from: "n_missing", to: "n_or", toPort: "in1" }),
        wire({ id: "w5", from: "n_md2", to: "n_or", fromPort: "nope", toPort: "in2" }),
        wire({ id: "w6", from: "n_md2", to: "n_or", toPort: "in3" }),
      ],
    })

    expect(issues).toEqual([
      {
        code: "V12",
        message:
          "or node 'n_or' has heterogeneous inbound types (md, any) — every wire into an or must carry the same payload type",
        nodeId: "n_or",
        wireIds: ["w1", "w2", "w3"],
      },
    ])
  })

  it("ignores a wire from an undeclared output port (V5-invalid graphs)", () => {
    const badSource = wire({
      id: "w_bad",
      from: "n_bad",
      fromPort: "nope",
      to: "n_or",
      toPort: "in2",
    })
    const jsonIntoBad = wire({ id: "w_json", from: "n_json", to: "n_bad", toPort: "in1" })
    const mdIntoOr = wire({ id: "w_md", from: "n_md", to: "n_or", toPort: "in1" })

    const issues = arityIssues({
      nodes: [
        node("n_or", "or"),
        node("n_bad", "or"),
        node("n_md", "task"),
        node("n_json", "task"),
      ],
      entries: {
        n_or: gate("or", 2),
        n_bad: {
          known: true,
          ported: true,
          inputs: [{ id: "in1", type: "json" }],
          outputs: [{ id: "out", type: "any" }],
        },
        n_md: source("md"),
        n_json: source("json"),
      },
      wiredKeys: wired("n_or.in1", "n_or.in2", "n_bad.in1"),
      // No explicit liveWires: the fixture's declared-port liveness default is
      // what must exclude the undeclared source.
      wires: [badSource, jsonIntoBad, mdIntoOr],
    })

    expect(issues).toEqual([])
  })

  it("still flags genuine heterogeneous declared-port sources", () => {
    const mdIntoOr = wire({ id: "w_md", from: "n_md", to: "n_or", toPort: "in1" })
    const jsonIntoOr = wire({ id: "w_json", from: "n_json", to: "n_or", toPort: "in2" })

    const issues = arityIssues({
      nodes: [node("n_or", "or"), node("n_md", "task"), node("n_json", "task")],
      entries: { n_or: gate("or", 2), n_md: source("md"), n_json: source("json") },
      wiredKeys: wired("n_or.in1", "n_or.in2"),
      // The default declared-port liveness must keep both wires here.
      wires: [mdIntoOr, jsonIntoOr],
    })

    expect(issues).toEqual([
      {
        code: "V12",
        message:
          "or node 'n_or' has heterogeneous inbound types (md, json) — every wire into an or must carry the same payload type",
        nodeId: "n_or",
        wireIds: ["w_md", "w_json"],
      },
    ])
  })

  it("resolves a chained or to the type it forwards", () => {
    const issues = arityIssues({
      nodes: [
        node("n_or", "or"),
        node("n_or1", "or"),
        node("n_md", "task"),
        node("n_json", "task"),
      ],
      entries: {
        n_or: gate("or", 2),
        n_or1: {
          known: true,
          ported: true,
          inputs: [{ id: "in1", type: "md", required: false }],
          outputs: [{ id: "out", type: "any" }],
        },
        n_md: source("md"),
        n_json: source("json"),
      },
      wiredKeys: wired("n_or.in1", "n_or.in2", "n_or1.in1"),
      wires: [
        wire({ id: "w1", from: "n_or1", to: "n_or", toPort: "in1" }),
        wire({ id: "w2", from: "n_json", to: "n_or", toPort: "in2" }),
        wire({ id: "w3", from: "n_md", to: "n_or1", toPort: "in1", fromPort: "out" }),
      ],
    })

    expect(issues).toEqual([
      {
        code: "V12",
        message:
          "or node 'n_or' has heterogeneous inbound types (md, json) — every wire into an or must carry the same payload type",
        nodeId: "n_or",
        wireIds: ["w1", "w2"],
      },
    ])
  })
})

describe("V12 live-wire narrowing through validateGraph (issue #6 residual)", () => {
  const port = (id: string, type: PortType): Port => ({ id, type })
  const spec = (inputs: readonly Port[], outputs: readonly Port[]): PortsResolution => ({
    known: true,
    ported: true,
    inputs,
    outputs,
  })
  const orSpec = (): PortsResolution =>
    spec([port("in1", "any"), port("in2", "any")], [port("out", "any")])
  const link = (input: {
    readonly id: string
    readonly from: string
    readonly to: string
    readonly toPort: string
    readonly fromPort?: string
  }) => ({
    id: input.id,
    from: { node: input.from, port: input.fromPort ?? "out" },
    to: { node: input.to, port: input.toPort },
  })
  const keyed = (id: string, kind: "agent", key: string) => ({ id, kind, key, x: 0, y: 0 })
  const orNode = (id: string) => ({ id, kind: "or", x: 0, y: 0 })
  const run = (
    nodes: readonly unknown[],
    wires: readonly unknown[],
    table: Readonly<Record<string, PortsResolution>>,
  ): ValidationResult => validateGraph({ version: 2, nodes, wires }, (id) => table[id])

  it("ignores a V5-invalid or source but still flags declared heterogeneity", () => {
    const undeclared = run(
      [
        keyed("n_js", "agent", "js"),
        keyed("n_js2", "agent", "js2"),
        orNode("n_y"),
        keyed("n_a", "agent", "a"),
        keyed("n_b", "agent", "b"),
        orNode("n_x"),
      ],
      [
        link({ id: "w3", from: "n_js", to: "n_y", toPort: "in1" }),
        link({ id: "w4", from: "n_y", to: "n_x", toPort: "in1", fromPort: "nope" }),
        link({ id: "w5", from: "n_a", to: "n_x", toPort: "in1" }),
        link({ id: "w6", from: "n_b", to: "n_x", toPort: "in2" }),
        link({ id: "w7", from: "n_js2", to: "n_y", toPort: "in2" }),
      ],
      {
        n_js: spec([], [port("out", "json")]),
        n_js2: spec([], [port("out", "json")]),
        n_y: orSpec(),
        n_a: spec([], [port("out", "md")]),
        n_b: spec([], [port("out", "md")]),
        n_x: orSpec(),
      },
    )

    expect(undeclared.errors.filter((issue) => issue.code === "V5")).toHaveLength(1)
    expect(undeclared.errors.filter((issue) => issue.code === "V12")).toEqual([])

    const heterogeneous = run(
      [keyed("n_md", "agent", "md"), keyed("n_json", "agent", "json"), orNode("n_or")],
      [
        link({ id: "w3", from: "n_md", to: "n_or", toPort: "in1" }),
        link({ id: "w4", from: "n_json", to: "n_or", toPort: "in2" }),
      ],
      {
        n_md: spec([], [port("out", "md")]),
        n_json: spec([], [port("out", "json")]),
        n_or: orSpec(),
      },
    )

    expect(
      heterogeneous.errors.filter((issue) => issue.code === "V12").map((issue) => issue.message),
    ).toEqual([
      "or node 'n_or' has heterogeneous inbound types (md, json) — every wire into an or must carry the same payload type",
    ])
  })
})
