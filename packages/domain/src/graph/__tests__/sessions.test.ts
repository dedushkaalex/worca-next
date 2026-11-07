import { describe, expect, it } from "vitest"
import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { classifyLoops } from "../loops.ts"
import { consecutiveIssue, sessionsOf, settingsOf } from "../sessions.ts"
import type { PortsResolution } from "../types.ts"

const SID = "s_aaaaaaa1"
const OTHER_SID = "s_bbbbbbb2"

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
  extra: { readonly loop?: boolean; readonly when?: string } = {},
): Port => ({ id, type, ...extra })

const ports = (
  input: { readonly inputs?: readonly Port[]; readonly outputs?: readonly Port[] } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: input.inputs ?? [],
  outputs: input.outputs ?? [],
})

const lookup =
  (
    table: Readonly<Record<string, PortsResolution>>,
  ): ((id: string) => PortsResolution | undefined) =>
  (id) =>
    table[id]

const model = (input: {
  readonly nodes: readonly GraphNode[]
  readonly wires?: readonly GraphWire[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly settings?: Readonly<Record<string, unknown>>
}) => {
  const wires = input.wires ?? []
  const portsOf = lookup(input.entries)

  return {
    nodes: input.nodes,
    wires,
    loops: classifyLoops(input.nodes, wires, portsOf),
    settings: input.settings ?? {},
  }
}

const chainPorts = (): PortsResolution =>
  ports({ inputs: [port("in", "md")], outputs: [port("out", "md")] })

const seededAgents = (): GraphNode[] => [
  node("n_task", "task"),
  node("n_a", "agent", { session: SID }),
  node("n_b", "agent", { session: SID }),
]

const seededEntries = (): Record<string, PortsResolution> => ({
  n_task: ports({ outputs: [port("task", "md")] }),
  n_a: ports({ inputs: [port("seed", "md")], outputs: [port("out", "md")] }),
  n_b: ports({ inputs: [port("seed", "md")], outputs: [port("out", "md")] }),
})

describe("settingsOf", () => {
  it("fills the baseline defaults for an absent or empty map", () => {
    expect(settingsOf(null)).toEqual({
      label: "One session",
      mode: "subagents",
      hostModel: null,
      hostEffort: null,
    })
    expect(settingsOf({ label: "  ", mode: "nope" })).toEqual({
      label: "One session",
      mode: "subagents",
      hostModel: null,
      hostEffort: null,
    })
  })

  it("keeps valid values and the shared mode", () => {
    expect(
      settingsOf({ label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" }),
    ).toEqual({
      label: "Pair",
      mode: "shared",
      hostModel: "m",
      hostEffort: "high",
    })
  })
})

describe("sessionsOf", () => {
  it("groups agents by a well-formed session id only", () => {
    const nodes = [
      node("n_a", "agent", { session: SID }),
      node("n_b", "agent", { session: SID }),
      node("n_script", "script", { session: SID }),
      node("n_bad", "agent", { session: "nope" }),
      node("n_plain", "agent"),
    ]
    const sessions = sessionsOf(model({ nodes, entries: {} }))

    expect(sessions.map((session) => session.sid)).toEqual([SID])
    expect(sessions[0]?.members).toEqual(["n_a", "n_b"])
  })

  it("reads the sparse settings map and falls back to the defaults", () => {
    const sessions = sessionsOf(
      model({
        nodes: [
          node("n_a", "agent", { session: SID }),
          node("n_b", "agent", { session: SID }),
          node("n_c", "agent", { session: OTHER_SID }),
          node("n_d", "agent", { session: OTHER_SID }),
        ],
        entries: {},
        settings: { [SID]: { label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" } },
      }),
    )

    const shown = sessions.map((session) => [session.sid, session.settings])

    expect(shown).toEqual([
      [SID, { label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" }],
      [OTHER_SID, { label: "One session", mode: "subagents", hostModel: null, hostEffort: null }],
    ])
  })

  it("closes flow cards that ride between members, and lists the boundary wires", () => {
    const nodes = [
      node("n_a", "agent", { session: SID }),
      node("n_and", "and"),
      node("n_b", "agent", { session: SID }),
      node("n_out", "agent"),
    ]
    const wires = [
      wire({ id: "w1", from: "n_a", to: "n_and", toPort: "in1" }),
      wire({ id: "w2", from: "n_and", to: "n_b", fromPort: "out", toPort: "in1" }),
      wire({ id: "w3", from: "n_b", to: "n_out", toPort: "in1" }),
    ]
    const andPorts = ports({ inputs: [port("in1", "md")], outputs: [port("out", "md")] })
    const [session] = sessionsOf(model({ nodes, wires, entries: { n_and: andPorts } }))

    expect(session?.members).toEqual(["n_a", "n_b"])
    expect(session?.flows).toEqual(["n_and"])
    expect(session?.internalWires).toEqual(["w1", "w2"])
    expect(session?.exitWires).toEqual(["w3"])
    expect(session?.entryWires).toEqual([])
  })
})

describe("consecutiveIssue", () => {
  it("is clean for a straight chain and for fewer than two members", () => {
    const nodes = [node("n_a", "agent", { session: SID }), node("n_b", "agent", { session: SID })]
    const input = model({
      nodes,
      wires: [wire({ id: "w1", from: "n_a", to: "n_b" })],
      entries: { n_a: chainPorts(), n_b: chainPorts() },
    })

    expect(consecutiveIssue(input, ["n_a", "n_b"])).toBeNull()
    expect(consecutiveIssue(input, ["n_a"])).toBeNull()
  })

  it("reports members that are not wired together", () => {
    const input = model({ nodes: seededAgents(), entries: seededEntries() })

    expect(consecutiveIssue(input, ["n_a", "n_b"])).toEqual({
      kind: "disconnected",
      a: "n_a",
      b: "n_b",
    })
  })

  it("reports an outside card that runs between two connected members", () => {
    const nodes = [
      node("n_a", "agent", { session: SID }),
      node("n_b", "agent", { session: SID }),
      node("n_c", "agent"),
    ]
    const wires = [
      wire({ id: "w1", from: "n_a", to: "n_b" }),
      wire({ id: "w2", from: "n_a", to: "n_c" }),
      wire({ id: "w3", from: "n_c", to: "n_b", toPort: "in2" }),
    ]
    const entries = {
      n_a: ports({ outputs: [port("out", "md")] }),
      n_b: ports({ inputs: [port("in", "md"), port("in2", "md")] }),
      n_c: chainPorts(),
    }
    const input = model({ nodes, wires, entries })

    expect(consecutiveIssue(input, ["n_a", "n_b"])).toEqual({
      kind: "between",
      via: "n_c",
      a: "n_a",
      b: "n_b",
    })
  })

  it("marks a loop wire that crosses the closure", () => {
    const nodes = [
      node("n_a", "agent", { session: SID }),
      node("n_b", "agent", { session: SID }),
      node("n_c", "agent"),
    ]
    const wires = [
      wire({ id: "w1", from: "n_a", to: "n_b" }),
      wire({ id: "w2", from: "n_b", to: "n_c" }),
      wire({ id: "w3", from: "n_c", to: "n_b", toPort: "back" }),
    ]
    const entries = {
      n_a: ports({ outputs: [port("out", "md")] }),
      n_b: ports({
        inputs: [port("in", "md"), port("back", "md", { loop: true })],
        outputs: [port("out", "md", { when: "blocking" })],
      }),
      n_c: ports({
        inputs: [port("in", "md", { loop: true })],
        outputs: [port("out", "md", { when: "blocking" })],
      }),
    }
    const [session] = sessionsOf(model({ nodes, wires, entries }))

    expect(session?.crossingLoops).toEqual(["w2", "w3"])
  })
})
