import { describe, expect, it } from "vitest"
import type { GraphNode, Port, PortType } from "@worca-next/contracts"
import { checkAwaitAll, checkExpands } from "../inputs-rules.ts"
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

const plain = (id: string, type: PortType): Port => ({ id, type })
const expandable = (id: string, type: PortType): Port => ({ id, type, expands: true })
const looping = (id: string, type: PortType): Port => ({ id, type, loop: true })

const ports = (inputs: readonly Port[]): PortsResolution => ({
  known: true,
  ported: true,
  inputs,
  outputs: [],
})

const unported: PortsResolution = {
  known: false,
  ported: false,
  inputs: [expandable("in1", "md")],
  outputs: [],
}

const lookup =
  (entries: Readonly<Record<string, PortsResolution>>) =>
  (id: string): PortsResolution | undefined =>
    entries[id]

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

const expandIssues = (input: {
  nodes: readonly GraphNode[]
  entries: Readonly<Record<string, PortsResolution>>
}): Issue[] =>
  collect((add) => {
    checkExpands({ nodes: input.nodes, portsOf: lookup(input.entries) }, add)
  })

const awaitAllIssues = (input: {
  nodes: readonly GraphNode[]
  entries: Readonly<Record<string, PortsResolution>>
  wiredKeys?: ReadonlySet<string>
  loopInputs?: ReadonlySet<string>
}): Issue[] =>
  collect((add) => {
    checkAwaitAll(
      {
        nodes: input.nodes,
        portsOf: lookup(input.entries),
        wiredInputs: input.wiredKeys ?? new Set<string>(),
        loopInputs: input.loopInputs ?? new Set<string>(),
      },
      add,
    )
  })

const wired = (...keys: string[]): ReadonlySet<string> => new Set(keys)

describe("checkExpands (V14)", () => {
  it("reports every expands port that is not json", () => {
    const issues = expandIssues({
      nodes: [node("n_agent", "agent"), node("n_script", "script")],
      entries: {
        n_agent: ports([plain("in1", "md"), expandable("in2", "void"), plain("in3", "json")]),
        n_script: ports([expandable("in1", "any")]),
      },
    })

    expect(issues).toEqual([
      {
        code: "V14",
        message: "input 'n_agent.in2' declares expands but is 'void' — expands inputs must be json",
        nodeId: "n_agent",
        portId: "in2",
      },
      {
        code: "V14",
        message: "input 'n_script.in1' declares expands but is 'any' — expands inputs must be json",
        nodeId: "n_script",
        portId: "in1",
      },
    ])
  })

  it("is clean for json expands inputs and for unported nodes", () => {
    const issues = expandIssues({
      nodes: [node("n_agent", "agent"), node("n_task", "task"), node("n_unported", "agent")],
      entries: {
        n_agent: ports([expandable("in1", "json"), plain("in2", "md")]),
        n_task: ports([plain("in1", "md")]),
        n_unported: unported,
      },
    })

    expect(issues).toEqual([])
  })
})

describe("checkAwaitAll (V16)", () => {
  it("reports awaitAll with fewer than two wired non-loop inputs", () => {
    const issues = awaitAllIssues({
      nodes: [
        node("n_one", "agent", { awaitAll: true }),
        node("n_none", "script", { awaitAll: true }),
      ],
      entries: {
        n_one: ports([plain("in1", "md"), plain("in2", "md")]),
        n_none: ports([plain("in1", "md"), plain("in2", "md")]),
      },
      wiredKeys: wired("n_one.in1"),
    })

    expect(issues).toEqual([
      {
        code: "V16",
        message:
          "node 'n_one' sets awaitAll but has 1 wired non-loop input(s) — the barrier is a no-op",
        nodeId: "n_one",
      },
      {
        code: "V16",
        message:
          "node 'n_none' sets awaitAll but has 0 wired non-loop input(s) — the barrier is a no-op",
        nodeId: "n_none",
      },
    ])
  })

  it("is clean when two non-loop inputs are wired", () => {
    const issues = awaitAllIssues({
      nodes: [node("n_agent", "agent", { awaitAll: true })],
      entries: { n_agent: ports([plain("in1", "md"), plain("in2", "md"), plain("in3", "md")]) },
      wiredKeys: wired("n_agent.in1", "n_agent.in2"),
    })

    expect(issues).toEqual([])
  })

  it("exempts loop ports and loop-input keys from the barrier count", () => {
    const issues = awaitAllIssues({
      nodes: [node("n_agent", "agent", { awaitAll: true })],
      entries: {
        n_agent: ports([plain("in1", "md"), looping("back", "md"), plain("gate", "md")]),
      },
      wiredKeys: wired("n_agent.in1", "n_agent.back", "n_agent.gate"),
      loopInputs: wired("n_agent.gate"),
    })

    expect(issues).toEqual([
      {
        code: "V16",
        message:
          "node 'n_agent' sets awaitAll but has 1 wired non-loop input(s) — the barrier is a no-op",
        nodeId: "n_agent",
      },
    ])
  })

  it("ignores non-keyed kinds, a falsy awaitAll and unported nodes", () => {
    const issues = awaitAllIssues({
      nodes: [
        node("n_task", "task", { awaitAll: true }),
        node("n_off", "agent", { awaitAll: false }),
        node("n_plain", "script"),
        node("n_unported", "agent", { awaitAll: true }),
      ],
      entries: {
        n_task: ports([plain("in1", "md")]),
        n_off: ports([plain("in1", "md")]),
        n_plain: ports([plain("in1", "md")]),
        n_unported: unported,
      },
      wiredKeys: wired("n_off.in1"),
    })

    expect(issues).toEqual([])
  })
})
