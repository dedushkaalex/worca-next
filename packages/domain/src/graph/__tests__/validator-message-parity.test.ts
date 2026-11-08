import { describe, expect, it } from "vitest"
import type { Port, PortType } from "@worca-next/contracts"
import type { Issue, PortsFn, PortsResolution, ValidationResult } from "../types.ts"
import { validateGraph } from "../validation.ts"

const port = (id: string, type: PortType, required = false): Port => ({ id, type, required })

const spec = (inputs: readonly Port[], outputs: readonly Port[]): PortsResolution => ({
  known: true,
  ported: true,
  inputs,
  outputs,
})

const unported = (): PortsResolution => ({ known: true, ported: false, inputs: [], outputs: [] })

const orSpec = (): PortsResolution =>
  spec([port("in1", "any"), port("in2", "any")], [port("out", "any")])

const portsOf =
  (table: Readonly<Record<string, PortsResolution>>): PortsFn =>
  (id) =>
    table[id]

const wire = (entry: {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly fromPort?: string
  readonly toPort?: string
}) => ({
  id: entry.id,
  from: { node: entry.from, port: entry.fromPort ?? "out" },
  to: { node: entry.to, port: entry.toPort ?? "in1" },
})

const check = (
  template: unknown,
  table: Readonly<Record<string, PortsResolution>>,
): ValidationResult => validateGraph(template, portsOf(table))

const messages = (result: ValidationResult, code: string): string[] =>
  result.errors.filter((issue) => issue.code === code).map((issue) => issue.message)

const issues = (result: ValidationResult, code: string): Issue[] =>
  result.errors.filter((issue) => issue.code === code)

const task = { id: "n_task", kind: "task", x: 0, y: 0 }
const agent = { id: "n_agent", kind: "agent", key: "planner", x: 0, y: 0 }
const end = { id: "n_end", kind: "end", x: 0, y: 0 }

const trunkPorts = {
  n_task: spec([], [port("task", "md")]),
  n_agent: spec([port("in1", "md", true)], [port("out", "md")]),
  n_end: spec([port("result", "md", true)], []),
}

const trunk = {
  version: 2,
  nodes: [task, agent, end],
  wires: [
    wire({ id: "w1", from: "n_task", to: "n_agent", fromPort: "task" }),
    wire({ id: "w2", from: "n_agent", to: "n_end", toPort: "result" }),
  ],
}

describe("V3 message parity", () => {
  it("names the expected kind vocabulary on an unknown kind", () => {
    const result = check(
      { ...trunk, nodes: [...trunk.nodes, { id: "n_x", kind: "loop", x: 0, y: 0 }] },
      trunkPorts,
    )

    expect(messages(result, "V3")).toEqual([
      `node 'n_x' has unknown kind "loop" — expected one of agent, script, task, end, and, or, combine`,
    ])
  })

  it("treats an empty key on a keyed kind as missing", () => {
    const result = check({ ...trunk, nodes: [task, { ...agent, key: "" }, end] }, trunkPorts)

    expect(messages(result, "V3")).toEqual(["agent node 'n_agent' must declare a key"])
  })

  it("keeps a truthy non-string key out of V3 (baseline `!n.key`)", () => {
    const result = check({ ...trunk, nodes: [task, { ...agent, key: 42 }, end] }, trunkPorts)

    expect(messages(result, "V3")).toEqual([])
  })
})

describe("V4 message parity", () => {
  it("hardcodes 'agent' in the unported-sidecar sentence for both keyed kinds", () => {
    const nodes = [
      task,
      end,
      { id: "n_a", kind: "agent", key: "a2", x: 0, y: 0 },
      { id: "n_scr", kind: "script", key: "report", x: 0, y: 0 },
    ]
    const result = check(
      {
        version: 2,
        nodes,
        wires: [
          wire({ id: "w1", from: "n_task", to: "n_end", fromPort: "task", toPort: "result" }),
        ],
      },
      { ...trunkPorts, n_a: unported(), n_scr: unported() },
    )

    expect(messages(result, "V4")).toEqual([
      `agent "a2" has no v2 ports — port its sidecar to metaVersion 2`,
      `agent "report" has no v2 ports — port its sidecar to metaVersion 2`,
    ])
  })
})

describe("V7 message parity", () => {
  it("appends the or-card sentence and reports every extra inbound wire", () => {
    const ports: Record<string, PortsResolution> = {
      ...trunkPorts,
      n_a1: spec([], [port("out", "md")]),
      n_a2: spec([], [port("out", "md")]),
      n_a3: spec([], [port("out", "md")]),
    }
    const nodes = [
      task,
      agent,
      end,
      { id: "n_a1", kind: "agent", key: "a1", x: 0, y: 0 },
      { id: "n_a2", kind: "agent", key: "a2", x: 0, y: 0 },
      { id: "n_a3", kind: "agent", key: "a3", x: 0, y: 0 },
    ]
    const wires = [
      wire({ id: "w1", from: "n_a1", to: "n_agent" }),
      wire({ id: "w2", from: "n_a2", to: "n_agent" }),
      wire({ id: "w3", from: "n_a3", to: "n_agent" }),
      wire({ id: "w4", from: "n_task", to: "n_end", fromPort: "task", toPort: "result" }),
    ]
    const result = check({ version: 2, nodes, wires }, ports)

    expect(issues(result, "V7")).toEqual([
      {
        code: "V7",
        message:
          "input 'n_agent.in1' already has an inbound wire — every input accepts at most one (fan in through an or card)",
        nodeId: "n_agent",
        portId: "in1",
        wireId: "w2",
      },
      {
        code: "V7",
        message:
          "input 'n_agent.in1' already has an inbound wire — every input accepts at most one (fan in through an or card)",
        nodeId: "n_agent",
        portId: "in1",
        wireId: "w3",
      },
    ])
  })
})

describe("V8 message and or-resolution parity", () => {
  it("names both endpoints on a plain type mismatch", () => {
    const ports: Record<string, PortsResolution> = {
      ...trunkPorts,
      n_src: spec([], [port("out", "json")]),
    }
    const nodes = [...trunk.nodes, { id: "n_src", kind: "agent", key: "src", x: 0, y: 0 }]
    const wires = [...trunk.wires, wire({ id: "w3", from: "n_src", to: "n_agent", toPort: "docs" })]
    const result = check(
      { version: 2, nodes, wires },
      {
        ...ports,
        n_agent: spec([port("in1", "md", true), port("docs", "md")], [port("out", "md")]),
      },
    )

    expect(messages(result, "V8")).toEqual([
      `wire 'w3' type mismatch: json -> md (n_src.out -> n_agent.docs)`,
    ])
  })

  it("still compares a declared any on a non-or source", () => {
    const nodes = [...trunk.nodes, { id: "n_src", kind: "agent", key: "src", x: 0, y: 0 }]
    const wires = [...trunk.wires, wire({ id: "w3", from: "n_src", to: "n_agent", toPort: "docs" })]
    const result = check(
      { version: 2, nodes, wires },
      {
        ...trunkPorts,
        n_agent: spec([port("in1", "md", true), port("docs", "md")], [port("out", "md")]),
        n_src: spec([], [port("out", "any")]),
      },
    )

    expect(messages(result, "V8")).toEqual([
      `wire 'w3' type mismatch: any -> md (n_src.out -> n_agent.docs)`,
    ])
  })

  it("resolves an or output through its inbound wires (was a false positive)", () => {
    const nodes = [
      ...trunk.nodes,
      { id: "n_aux", kind: "agent", key: "aux", x: 0, y: 0 },
      { id: "n_or", kind: "or", x: 0, y: 0 },
      { id: "n_sink", kind: "agent", key: "sink", x: 0, y: 0 },
    ]
    const wires = [
      ...trunk.wires,
      wire({ id: "w3", from: "n_task", to: "n_or", fromPort: "task", toPort: "in1" }),
      wire({ id: "w4", from: "n_aux", to: "n_or", toPort: "in2" }),
      wire({ id: "w5", from: "n_or", to: "n_sink" }),
    ]
    const result = check(
      { version: 2, nodes, wires },
      {
        ...trunkPorts,
        n_aux: spec([], [port("out", "md")]),
        n_or: orSpec(),
        n_sink: spec([port("in1", "md")], [port("out", "md")]),
      },
    )

    expect(result.errors).toEqual([])
  })

  it("walks chained ors when resolving the output type", () => {
    const nodes = [
      ...trunk.nodes,
      { id: "n_aux", kind: "agent", key: "aux", x: 0, y: 0 },
      { id: "n_or1", kind: "or", x: 0, y: 0 },
      { id: "n_or2", kind: "or", x: 0, y: 0 },
      { id: "n_sink", kind: "agent", key: "sink", x: 0, y: 0 },
    ]
    const wires = [
      ...trunk.wires,
      wire({ id: "w3", from: "n_task", to: "n_or1", fromPort: "task", toPort: "in1" }),
      wire({ id: "w4", from: "n_aux", to: "n_or1", toPort: "in2" }),
      wire({ id: "w5", from: "n_or1", to: "n_or2", toPort: "in1" }),
      wire({ id: "w6", from: "n_task", to: "n_or2", fromPort: "task", toPort: "in2" }),
      wire({ id: "w7", from: "n_or2", to: "n_sink" }),
    ]
    const result = check(
      { version: 2, nodes, wires },
      {
        ...trunkPorts,
        n_aux: spec([], [port("out", "md")]),
        n_or1: orSpec(),
        n_or2: orSpec(),
        n_sink: spec([port("in1", "md")], [port("out", "md")]),
      },
    )

    expect(result.errors).toEqual([])
  })

  it("keeps an honest mismatch through a resolved or", () => {
    const nodes = [
      ...trunk.nodes,
      { id: "n_js1", kind: "agent", key: "js1", x: 0, y: 0 },
      { id: "n_js2", kind: "agent", key: "js2", x: 0, y: 0 },
      { id: "n_or", kind: "or", x: 0, y: 0 },
      { id: "n_sink", kind: "agent", key: "sink", x: 0, y: 0 },
    ]
    const wires = [
      ...trunk.wires,
      wire({ id: "w3", from: "n_js1", to: "n_or", toPort: "in1" }),
      wire({ id: "w4", from: "n_js2", to: "n_or", toPort: "in2" }),
      wire({ id: "w5", from: "n_or", to: "n_sink" }),
    ]
    const result = check(
      { version: 2, nodes, wires },
      {
        ...trunkPorts,
        n_js1: spec([], [port("out", "json")]),
        n_js2: spec([], [port("out", "json")]),
        n_or: orSpec(),
        n_sink: spec([port("in1", "md")], [port("out", "md")]),
      },
    )

    expect(messages(result, "V8")).toEqual([
      `wire 'w5' type mismatch: json -> md (n_or.out -> n_sink.in1)`,
    ])
  })
})
