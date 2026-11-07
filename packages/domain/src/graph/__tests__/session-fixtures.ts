import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { classifyLoops } from "../loops.ts"
import { addIssue } from "../rules.ts"
import { sessionsOf, settingsOf, type SessionSpec } from "../sessions.ts"
import type { SessionRuleInput } from "../session-rules.ts"
import type { AddIssue, Issue, PortsResolution } from "../types.ts"

export const SID = "s_aaaaaaa1"
export const OTHER_SID = "s_bbbbbbb2"

export const node = (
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

export const wire = (input: {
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

export const port = (
  id: string,
  type: PortType,
  extra: { readonly loop?: boolean; readonly expands?: boolean; readonly when?: string } = {},
): Port => ({ id, type, ...extra })

export const ports = (
  input: { readonly inputs?: readonly Port[]; readonly outputs?: readonly Port[] } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: input.inputs ?? [],
  outputs: input.outputs ?? [],
})

export const lookup =
  (
    table: Readonly<Record<string, PortsResolution>>,
  ): ((id: string) => PortsResolution | undefined) =>
  (id) =>
    table[id]

export const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run(addIssue(issues))

  return issues
}

export const spec = (sid: string, members: readonly string[]): SessionSpec => ({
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

export const ruleInput = (input: {
  readonly nodes: readonly GraphNode[]
  readonly wires?: readonly GraphWire[]
  readonly entries?: Readonly<Record<string, PortsResolution>>
  readonly sessions?: readonly SessionSpec[]
  readonly settings?: Readonly<Record<string, unknown>>
}): SessionRuleInput => {
  const wires = input.wires ?? []
  const portsOf = lookup(input.entries ?? {})

  return {
    nodes: input.nodes,
    wires,
    portsOf,
    wiredInputs: new Set(wires.map((entry) => `${entry.to.node}.${entry.to.port}`)),
    loops: classifyLoops(input.nodes, wires, portsOf),
    sessions: input.sessions ?? [],
    settings: input.settings ?? {},
  }
}

export const derived = (input: {
  readonly nodes: readonly GraphNode[]
  readonly wires?: readonly GraphWire[]
  readonly entries?: Readonly<Record<string, PortsResolution>>
  readonly settings?: Readonly<Record<string, unknown>>
}): SessionRuleInput => {
  const base = ruleInput(input)

  return {
    ...base,
    sessions: sessionsOf({
      nodes: base.nodes,
      wires: base.wires,
      loops: base.loops,
      settings: base.settings,
    }),
  }
}

export const chainPorts = (): PortsResolution =>
  ports({ inputs: [port("in", "md")], outputs: [port("out", "md")] })

/** A task card feeding both members' `seed` inputs keeps the pair reachable
 *  without a session edge. */
export const seededPair = (): SessionRuleInput =>
  derived({
    nodes: [
      node("n_task", "task"),
      node("n_a", "agent", { session: SID }),
      node("n_b", "agent", { session: SID }),
    ],
    wires: [
      wire({ id: "ws_a", from: "n_task", fromPort: "task", to: "n_a", toPort: "seed" }),
      wire({ id: "ws_b", from: "n_task", fromPort: "task", to: "n_b", toPort: "seed" }),
    ],
    entries: {
      n_task: ports({ outputs: [port("task", "md")] }),
      n_a: ports({ inputs: [port("seed", "md")], outputs: [port("out", "md")] }),
      n_b: ports({ inputs: [port("seed", "md")], outputs: [port("out", "md")] }),
    },
  })

/** Two session members wired `n_a -> n_b`, with the members' own ports. */
export const connectedPair = (): SessionRuleInput =>
  derived({
    nodes: [node("n_a", "agent", { session: SID }), node("n_b", "agent", { session: SID })],
    wires: [wire({ id: "w1", from: "n_a", to: "n_b" })],
    entries: { n_a: ports({ outputs: [port("out", "md")] }), n_b: chainPorts() },
  })
