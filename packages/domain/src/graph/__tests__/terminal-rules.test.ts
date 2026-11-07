import { describe, expect, it } from "vitest"
import { AWAIT_PORT_ID, type GraphNode, type GraphWire, type Port } from "@worca-next/contracts"
import { addIssue, type AddIssue } from "../rules.ts"
import { checkBlockingTerminals, checkEndNode, checkTaskNode } from "../terminal-rules.ts"
import type { Issue, PortsResolution } from "../types.ts"

const node = (id: string, kind: GraphNode["kind"]): GraphNode => ({ id, kind, x: 0, y: 0 })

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
  extra: { readonly loop?: boolean; readonly when?: string } = {},
): Port => ({ id, type: "md", ...extra })

const ports = (
  input: {
    readonly inputs?: readonly Port[]
    readonly outputs?: readonly Port[]
    readonly known?: boolean
    readonly ported?: boolean
  } = {},
): PortsResolution => ({
  known: input.known ?? input.ported ?? true,
  ported: input.ported ?? true,
  inputs: input.inputs ?? [],
  outputs: input.outputs ?? [],
})

const lookup =
  (table: Readonly<Record<string, PortsResolution>>) =>
  (id: string): PortsResolution | undefined =>
    table[id]

const nodeById = (nodes: readonly GraphNode[]): ReadonlyMap<string, GraphNode> =>
  new Map(nodes.map((entry) => [entry.id, entry] as const))

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

const BLOCKING = ports({ outputs: [port("out", { when: "blocking" })] })
const ALWAYS = ports({ outputs: [port("out")] })
const UNPORTED = ports({ ported: false })
const TASK_PORTS = ports({ outputs: [port("task")] })

const blockingIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly liveWires: readonly GraphWire[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly loopInputs?: readonly string[]
}): Issue[] =>
  collect((add) => {
    checkBlockingTerminals(
      {
        liveWires: input.liveWires,
        nodeById: nodeById(input.nodes),
        portsOf: lookup(input.entries),
        loopInputs: new Set(input.loopInputs ?? []),
      },
      add,
    )
  })

const taskIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly liveWires?: readonly GraphWire[]
}): Issue[] =>
  collect((add) => {
    checkTaskNode(
      {
        nodes: input.nodes,
        portsOf: lookup(input.entries),
        liveWires: input.liveWires ?? [],
      },
      add,
    )
  })

const endIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly wiredInputs?: readonly string[]
}): Issue[] =>
  collect((add) => {
    checkEndNode(
      {
        nodes: input.nodes,
        portsOf: lookup(input.entries),
        wiredInputs: new Set(input.wiredInputs ?? []),
      },
      add,
    )
  })

describe("checkBlockingTerminals (V19)", () => {
  it("warns when a blocking output lands where no loop input is declared", () => {
    const issues = blockingIssues({
      nodes: [node("n_block", "agent"), node("n_worker", "agent")],
      liveWires: [wire({ id: "w1", from: "n_block", to: "n_worker" })],
      entries: { n_block: BLOCKING, n_worker: ports({ inputs: [port("in")] }) },
    })

    expect(issues).toEqual([
      {
        code: "V19",
        message:
          "blocking output 'n_block.out' is wired into 'n_worker.in', which is not a loop input",
        wireId: "w1",
      },
    ])
  })

  it("is clean when the target is a loop input", () => {
    const issues = blockingIssues({
      nodes: [node("n_block", "agent"), node("n_worker", "agent")],
      liveWires: [wire({ id: "w1", from: "n_block", to: "n_worker" })],
      entries: { n_block: BLOCKING },
      loopInputs: ["n_worker.in"],
    })

    expect(issues).toEqual([])
  })

  it("exempts AND/OR inK gates, the End result and the keyed await gate", () => {
    const issues = blockingIssues({
      nodes: [
        node("n_block", "agent"),
        node("n_and", "and"),
        node("n_or", "or"),
        node("n_end", "end"),
        node("n_agent", "agent"),
      ],
      liveWires: [
        wire({ id: "w_and", from: "n_block", to: "n_and", toPort: "in1" }),
        wire({ id: "w_or", from: "n_block", to: "n_or", toPort: "in2" }),
        wire({ id: "w_end", from: "n_block", to: "n_end", toPort: "result" }),
        wire({ id: "w_await", from: "n_block", to: "n_agent", toPort: AWAIT_PORT_ID }),
      ],
      entries: { n_block: BLOCKING },
    })

    expect(issues).toEqual([])
  })

  it("still warns for a combine payload input — only AND/OR valves are exempt", () => {
    const issues = blockingIssues({
      nodes: [node("n_block", "agent"), node("n_combine", "combine")],
      liveWires: [wire({ id: "w1", from: "n_block", to: "n_combine", toPort: "in1" })],
      entries: { n_block: BLOCKING },
    })

    expect(issues).toEqual([
      {
        code: "V19",
        message:
          "blocking output 'n_block.out' is wired into 'n_combine.in1', which is not a loop input",
        wireId: "w1",
      },
    ])
  })

  it("ignores always-sourced wires and unresolved sources", () => {
    const issues = blockingIssues({
      nodes: [node("n_always", "agent"), node("n_unknown", "agent"), node("n_worker", "agent")],
      liveWires: [
        wire({ id: "w_always", from: "n_always", to: "n_worker" }),
        wire({ id: "w_unknown", from: "n_unknown", to: "n_worker" }),
      ],
      entries: { n_always: ALWAYS, n_unknown: UNPORTED },
    })

    expect(issues).toEqual([])
  })
})

describe("checkTaskNode (V20)", () => {
  it("requires exactly one task node", () => {
    const none = taskIssues({ nodes: [], entries: {} })
    const two = taskIssues({
      nodes: [node("n_task1", "task"), node("n_task2", "task")],
      entries: {},
    })

    expect(none).toEqual([
      { code: "V20", message: "a template must declare exactly one task node (found 0)" },
    ])
    expect(two).toEqual([
      { code: "V20", message: "a template must declare exactly one task node (found 2)" },
    ])
  })

  it("reports a ported task with inputs and no outgoing task wire", () => {
    const issues = taskIssues({
      nodes: [node("n_task", "task")],
      entries: { n_task: ports({ inputs: [port("in")], outputs: [port("task")] }) },
    })

    expect(issues).toEqual([
      { code: "V20", message: "task node 'n_task' must declare zero inputs", nodeId: "n_task" },
      {
        code: "V20",
        message: "task node 'n_task' output 'task' must have at least one wire",
        nodeId: "n_task",
        incomplete: true,
      },
    ])
  })

  it("is clean with one input-free task wired out of its task output", () => {
    const issues = taskIssues({
      nodes: [node("n_task", "task")],
      entries: { n_task: TASK_PORTS },
      liveWires: [
        wire({ id: "w1", from: "n_task", fromPort: "task", to: "n_end", toPort: "result" }),
      ],
    })

    expect(issues).toEqual([])
  })

  it("skips port-level checks for an unresolved task node", () => {
    const issues = taskIssues({ nodes: [node("n_task", "task")], entries: {} })

    expect(issues).toEqual([])
  })
})

describe("checkEndNode (V21)", () => {
  it("requires exactly one end node", () => {
    const none = endIssues({ nodes: [], entries: {} })
    const two = endIssues({ nodes: [node("n_end1", "end"), node("n_end2", "end")], entries: {} })

    expect(none).toEqual([
      { code: "V21", message: "a template must declare exactly one end node (found 0)" },
    ])
    expect(two).toEqual([
      { code: "V21", message: "a template must declare exactly one end node (found 2)" },
    ])
  })

  it("reports a ported end with outputs and an unwired result", () => {
    const issues = endIssues({
      nodes: [node("n_end", "end")],
      entries: { n_end: ports({ inputs: [port("result")], outputs: [port("extra")] }) },
    })

    expect(issues).toEqual([
      { code: "V21", message: "end node 'n_end' must declare zero outputs", nodeId: "n_end" },
      {
        code: "V21",
        message: "end node 'n_end' input 'result' must be wired",
        nodeId: "n_end",
        incomplete: true,
      },
    ])
  })

  it("is clean with one output-free end whose result is wired", () => {
    const issues = endIssues({
      nodes: [node("n_end", "end")],
      entries: { n_end: ports({ inputs: [port("result")] }) },
      wiredInputs: ["n_end.result"],
    })

    expect(issues).toEqual([])
  })

  it("skips port-level checks for an unresolved end node", () => {
    const issues = endIssues({ nodes: [node("n_end", "end")], entries: {} })

    expect(issues).toEqual([])
  })
})

describe("terminal rules and unresolved vs known-but-unported nodes", () => {
  it("skips port checks for a known-but-unported task/end (V4 owns the resolution)", () => {
    const nodes = [node("n_task", "task"), node("n_end", "end")]
    const taskPorts = ports({ inputs: [port("x")], outputs: [port("task")], ported: false })
    const endPorts = ports({ inputs: [], outputs: [port("o")], ported: false })
    const taskTable = lookup({ n_task: taskPorts, n_end: endPorts })
    const endTable = lookup({ n_task: taskPorts, n_end: endPorts })
    const wired: ReadonlySet<string> = new Set<string>()
    const issues = collect((add) => {
      checkTaskNode({ nodes, portsOf: taskTable, liveWires: [] }, add)
      checkEndNode({ nodes, portsOf: endTable, wiredInputs: wired }, add)
    })

    expect(issues).toEqual([])
  })
})
