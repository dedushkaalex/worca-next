import { describe, expect, it } from "vitest"
import {
  AWAIT_PORT_ID,
  type GraphNode,
  type GraphWire,
  type Port,
  type PortType,
} from "@worca-next/contracts"
import { checkDoubleFire, checkReachability } from "../reachability-rules.ts"
import { addIssue, type AddIssue } from "../rules.ts"
import type { Issue, PortsResolution } from "../types.ts"

const node = (
  id: string,
  kind: GraphNode["kind"],
  config?: Readonly<Record<string, unknown>>,
): GraphNode => ({
  id,
  kind,
  x: 0,
  y: 0,
  ...(config === undefined ? {} : { config }),
})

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

const port = (
  id: string,
  type: PortType,
  extra: { readonly loop?: boolean; readonly synthetic?: boolean; readonly when?: string } = {},
): Port => ({ id, type, ...extra })

const ports = (
  input: {
    readonly inputs?: readonly Port[]
    readonly outputs?: readonly Port[]
    readonly ported?: boolean
  } = {},
): PortsResolution => ({
  known: input.ported ?? true,
  ported: input.ported ?? true,
  inputs: input.inputs ?? [],
  outputs: input.outputs ?? [],
})

type LookupPorts = (id: string) => PortsResolution | undefined

const portsOf =
  (table: Readonly<Record<string, PortsResolution>>): LookupPorts =>
  (id) =>
    table[id]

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

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

const reachIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly wires?: readonly GraphWire[]
}): Issue[] =>
  collect((add) => {
    checkReachability(
      { nodes: input.nodes, portsOf: portsOf(input.entries), liveWires: input.wires ?? [] },
      add,
    )
  })

const doubleFireIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly wires?: readonly GraphWire[]
  readonly loopInputs?: readonly string[]
}): Issue[] =>
  collect((add) => {
    checkDoubleFire(
      {
        nodes: input.nodes,
        portsOf: portsOf(input.entries),
        inbound: inboundOf(input.wires ?? []),
        loopInputs: new Set(input.loopInputs ?? []),
      },
      add,
    )
  })

const source = ports({ outputs: [port("out", "md")] })
const receiver = ports({ inputs: [port("in", "md")], outputs: [port("out", "md")] })
const taskSource = ports({ outputs: [port("task", "md")] })
const blockingSource = ports({ outputs: [port("out", "md", { when: "blocking" })] })
const gated = ports({
  inputs: [port("in1", "md"), port("in2", "md")],
  outputs: [port("out", "md")],
})

const alwaysSources = (): GraphNode[] => [node("n_src1", "agent"), node("n_src2", "agent")]

const alwaysWires = (to: string): GraphWire[] => [
  wire({ id: "w1", from: "n_src1", to, toPort: "in1" }),
  wire({ id: "w2", from: "n_src2", to, toPort: "in2" }),
]

const alwaysEntries = (extra: Readonly<Record<string, PortsResolution>>) => ({
  n_src1: source,
  n_src2: source,
  ...extra,
})

describe("checkReachability (V15)", () => {
  it("reports a node with no path from any entry", () => {
    const issues = reachIssues({
      nodes: [node("n_src", "agent"), node("n_sink", "agent"), node("n_lost", "agent")],
      entries: { n_src: source, n_sink: receiver, n_lost: receiver },
      wires: [wire({ id: "w1", from: "n_src", to: "n_sink" })],
    })

    expect(issues).toEqual([
      {
        code: "V15",
        message: "node 'n_lost' is unreachable from any entry",
        nodeId: "n_lost",
      },
    ])
  })

  it("is clean when every node hangs off an entry", () => {
    const issues = reachIssues({
      nodes: [node("n_src", "agent"), node("n_mid", "agent"), node("n_sink", "agent")],
      entries: { n_src: source, n_mid: receiver, n_sink: receiver },
      wires: [
        wire({ id: "w1", from: "n_src", to: "n_mid" }),
        wire({ id: "w2", from: "n_mid", to: "n_sink" }),
      ],
    })

    expect(issues).toEqual([])
  })

  it("does not treat the members of an unentered cycle as entries", () => {
    const issues = reachIssues({
      nodes: [node("n_a", "agent"), node("n_b", "agent")],
      entries: { n_a: receiver, n_b: receiver },
      wires: [
        wire({ id: "w_ab", from: "n_a", to: "n_b" }),
        wire({ id: "w_ba", from: "n_b", to: "n_a" }),
      ],
    })

    expect(issues.map((issue) => issue.nodeId)).toEqual(["n_a", "n_b"])
    expect(issues.map((issue) => issue.code)).toEqual(["V15", "V15"])
  })
})

describe("checkDoubleFire (V18)", () => {
  it("warns when two payload inputs come from always outputs", () => {
    const issues = doubleFireIssues({
      nodes: [node("n_a", "agent"), ...alwaysSources()],
      entries: alwaysEntries({ n_a: gated }),
      wires: alwaysWires("n_a"),
    })

    expect(issues).toEqual([
      {
        code: "V18",
        message:
          "agent node 'n_a' has 2 always-sourced payload inputs without awaitAll — it may double-fire on re-runs (enable Await-all or insert an AND card)",
        nodeId: "n_a",
      },
    ])
  })

  it("exempts task, blocking, await, loop, void, synthetic and unwired inputs", () => {
    const exempt = ports({
      inputs: [
        port("in1", "md"),
        port("in2", "md"),
        port(AWAIT_PORT_ID, "any"),
        port("back", "md", { loop: true }),
        port("in4", "md"),
        port("in5", "void"),
        port("in6", "md", { synthetic: true }),
        port("in7", "md"),
        port("in8", "md"),
      ],
      outputs: [port("out", "md")],
    })
    const issues = doubleFireIssues({
      nodes: [
        node("n_a", "agent"),
        node("n_task", "task"),
        node("n_block", "agent"),
        node("n_always", "agent"),
      ],
      entries: {
        n_a: exempt,
        n_task: taskSource,
        n_block: blockingSource,
        n_always: source,
      },
      loopInputs: ["n_a.in4"],
      wires: [
        wire({ id: "w1", from: "n_task", fromPort: "task", to: "n_a", toPort: "in1" }),
        wire({ id: "w2", from: "n_block", to: "n_a", toPort: "in2" }),
        wire({ id: "w3", from: "n_always", to: "n_a", toPort: AWAIT_PORT_ID }),
        wire({ id: "w4", from: "n_always", to: "n_a", toPort: "back" }),
        wire({ id: "w5", from: "n_always", to: "n_a", toPort: "in4" }),
        wire({ id: "w6", from: "n_always", to: "n_a", toPort: "in5" }),
        wire({ id: "w7", from: "n_always", to: "n_a", toPort: "in6" }),
        wire({ id: "w8", from: "n_always", to: "n_a", toPort: "in8" }),
      ],
    })

    expect(issues).toEqual([])
  })

  it("is silent when the node sets awaitAll", () => {
    const issues = doubleFireIssues({
      nodes: [node("n_a", "agent", { awaitAll: true }), ...alwaysSources()],
      entries: alwaysEntries({ n_a: gated }),
      wires: alwaysWires("n_a"),
    })

    expect(issues).toEqual([])
  })

  it("skips non-keyed kinds and nodes whose ports did not resolve", () => {
    const combine = ports({ inputs: [port("in1", "md"), port("in2", "md")], outputs: [] })
    const issues = doubleFireIssues({
      nodes: [node("n_c", "combine"), node("n_u", "agent"), ...alwaysSources()],
      entries: alwaysEntries({ n_c: combine }),
      wires: [...alwaysWires("n_c"), ...alwaysWires("n_u")],
    })

    expect(issues).toEqual([])
  })
})
