import { describe, expect, it } from "vitest"
import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { KNOWN_NODE_CONFIG, KNOWN_WIRE_CONFIG } from "@worca-next/contracts"
import { checkUnknownConfig } from "../config-rules.ts"
import { settingsOf, type SessionSpec } from "../sessions.ts"
import { addIssue, asNodes } from "../rules.ts"
import type { Issue } from "../types.ts"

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

const wire = (id: string, config?: Readonly<Record<string, unknown>>): GraphWire => ({
  id,
  from: { node: "n_agent", port: "out" },
  to: { node: "n_end", port: "result" },
  ...(config === undefined ? {} : { config }),
})

const sessionSpec = (sid: string, members: readonly string[]): SessionSpec => ({
  sid,
  members,
  closure: members,
  flows: [],
  internalWires: [],
  entryWires: [],
  exitWires: [],
  crossingLoops: [],
  settings: settingsOf(null),
})

const configOf = (keys: ReadonlySet<string>): Readonly<Record<string, boolean>> =>
  Object.fromEntries([...keys].map((key) => [key, true]))

const collect = (input: {
  nodes: readonly GraphNode[]
  wires: readonly GraphWire[]
  sessions?: readonly SessionSpec[]
  settings?: Readonly<Record<string, unknown>>
}): Issue[] => {
  const issues: Issue[] = []

  checkUnknownConfig(
    { ...input, sessions: input.sessions ?? [], settings: input.settings ?? {} },
    addIssue(issues),
  )

  return issues
}

describe("checkUnknownConfig (V17)", () => {
  it("reports unknown node config keys for the node's kind", () => {
    const issues = collect({
      nodes: [node("n_agent", "agent", { model: "opus", bogus: true, mystery: 1 })],
      wires: [],
    })

    expect(issues).toEqual([
      {
        code: "V17",
        message:
          "node 'n_agent' has unknown config key 'bogus' for kind 'agent' — preserved and ignored",
        nodeId: "n_agent",
      },
      {
        code: "V17",
        message:
          "node 'n_agent' has unknown config key 'mystery' for kind 'agent' — preserved and ignored",
        nodeId: "n_agent",
      },
    ])
  })

  it("reports unknown wire config keys", () => {
    const issues = collect({ nodes: [], wires: [wire("w_1", { maxCycles: 3, nope: true })] })

    expect(issues).toEqual([
      {
        code: "V17",
        message: "wire 'w_1' has unknown config key 'nope' — preserved and ignored",
        wireId: "w_1",
      },
    ])
  })

  it("exempts the session membership key on a node config", () => {
    const issues = collect({
      nodes: [node("n_agent", "agent", { session: "s_abcd1234" })],
      wires: [],
    })

    expect(issues).toEqual([])
  })

  it("accepts every key the vocabulary table knows", () => {
    const nodes = [
      node("n_agent", "agent", configOf(KNOWN_NODE_CONFIG.agent)),
      node("n_script", "script", configOf(KNOWN_NODE_CONFIG.script)),
      node("n_task", "task", configOf(KNOWN_NODE_CONFIG.task)),
      node("n_and", "and", configOf(KNOWN_NODE_CONFIG.and)),
      node("n_or", "or", configOf(KNOWN_NODE_CONFIG.or)),
      node("n_combine", "combine", configOf(KNOWN_NODE_CONFIG.combine)),
      node("n_end", "end", configOf(KNOWN_NODE_CONFIG.end)),
    ]
    const wires = [wire("w_1", configOf(KNOWN_WIRE_CONFIG))]

    expect(collect({ nodes, wires })).toEqual([])
  })

  it("skips nodes whose kind is not in the table (V3 owns unknown kinds)", () => {
    const nodes = asNodes({
      nodes: [{ id: "n_loop", kind: "loop", x: 0, y: 0, config: { bogus: true } }],
    })

    expect(collect({ nodes, wires: [] })).toEqual([])
  })

  it("does not warn when a node or wire has no config", () => {
    expect(collect({ nodes: [node("n_end", "end")], wires: [wire("w_1")] })).toEqual([])
  })
})

describe("checkUnknownConfig (V17) session settings", () => {
  it("reports an unknown session setting", () => {
    const issues = collect({
      nodes: [],
      wires: [],
      sessions: [sessionSpec("s_aaaaaaa1", ["n_a", "n_b"])],
      settings: { s_aaaaaaa1: { label: "Pair", wat: true } },
    })

    expect(issues).toEqual([
      {
        code: "V17",
        message: "session 's_aaaaaaa1' has unknown setting 'wat' — preserved and ignored",
        nodeId: "n_a",
      },
    ])
  })

  it("accepts every session vocabulary key", () => {
    const issues = collect({
      nodes: [],
      wires: [],
      sessions: [sessionSpec("s_aaaaaaa1", ["n_a", "n_b"])],
      settings: {
        s_aaaaaaa1: { label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" },
      },
    })

    expect(issues).toEqual([])
  })

  it("ignores settings of a sid that formed no session, and non-object values", () => {
    const issues = collect({
      nodes: [],
      wires: [],
      sessions: [sessionSpec("s_aaaaaaa1", ["n_a", "n_b"])],
      settings: { s_bbbbbbb2: { wat: true }, s_aaaaaaa1: "nope" },
    })

    expect(issues).toEqual([])
  })
})
