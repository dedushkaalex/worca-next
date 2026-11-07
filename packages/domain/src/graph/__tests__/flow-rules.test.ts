import { describe, expect, it } from "vitest"
import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { checkFlowArity, checkVerdictWiring } from "../flow-rules.ts"
import type { AddIssue } from "../rules.ts"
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
  readonly config?: Readonly<Record<string, unknown>>
}): GraphWire => ({
  id: input.id,
  from: { node: input.from, port: input.fromPort ?? "out" },
  to: { node: input.to, port: input.toPort ?? "in1" },
  ...(input.config === undefined ? {} : { config: input.config }),
})

const gate = (
  kind: "and" | "or" | "combine",
  arity: number,
  options: { readonly when?: Port["when"]; readonly verdict?: boolean } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: Array.from({ length: arity }, (_, index) => ({
    id: `in${index + 1}`,
    type: "md" as const,
    required: true,
  })),
  outputs: [
    {
      id: "out",
      type: kind === "and" ? "void" : kind === "combine" ? "md" : "any",
      when: options.when ?? "always",
    },
  ],
  meta: { verdict: options.verdict ?? false },
})

const source = (
  type: PortType,
  options: { readonly when?: Port["when"]; readonly verdict?: boolean } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: [],
  outputs: [{ id: "out", type, when: options.when ?? "always" }],
  meta: { verdict: options.verdict ?? false },
})

const unported = (): PortsResolution => ({
  known: false,
  ported: false,
  inputs: [{ id: "in1", type: "md", required: true }],
  outputs: [{ id: "out", type: "md", when: "blocking" }],
})

/** Ported resolution without `meta` — a producer may omit it; only `ported` gates us. */
const portedNoMeta = (when: Port["when"] = "always"): PortsResolution => {
  const { known, ported, inputs, outputs } = gate("or", 2, { when })

  return { known, ported, inputs, outputs }
}

/** Mutates a typed fixture into the malformed registry state a bad sidecar could produce. */
const malformedWhen = (): PortsResolution => {
  const ports = source("md")
  const out = ports.outputs[0]

  if (out !== undefined) {
    Object.assign(out, { when: "sometimes" })
  }

  return ports
}

const lookup = (entries: Readonly<Record<string, PortsResolution>>) => (id: string) => entries[id]
const wired = (...keys: string[]): ReadonlySet<string> => new Set(keys)
const gateKeys = (id: string, arity: number): string[] =>
  Array.from({ length: arity }, (_, index) => `${id}.in${index + 1}`)

const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run((code, message, extra = {}) => {
    issues.push({ code, message, ...extra })
  })

  return issues
}

const messages = (issues: Issue[]): string[] => issues.map((issue) => issue.message)
const codes = (issues: Issue[]): string[] => issues.map((issue) => issue.code)

const arityIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly wiredKeys?: ReadonlySet<string>
  readonly wires?: readonly GraphWire[]
}): Issue[] =>
  collect((add) => {
    checkFlowArity(
      {
        nodes: input.nodes,
        portsOf: lookup(input.entries),
        wiredInputs: input.wiredKeys ?? new Set<string>(),
        wires: input.wires ?? [],
      },
      add,
    )
  })

const verdictIssues = (input: {
  readonly nodes?: readonly GraphNode[]
  readonly entries?: Readonly<Record<string, PortsResolution>>
  readonly wires?: readonly GraphWire[]
  readonly loopWireIds?: ReadonlySet<string>
}): Issue[] =>
  collect((add) => {
    checkVerdictWiring(
      {
        nodes: input.nodes ?? [],
        portsOf: lookup(input.entries ?? {}),
        wires: input.wires ?? [],
        loopWireIds: input.loopWireIds ?? new Set<string>(),
      },
      add,
    )
  })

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

  it("accepts homogeneous or types and skips any/unresolvable inputs", () => {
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

    expect(issues).toEqual([])
  })
})

describe("checkVerdictWiring (V13)", () => {
  it("reports an unknown when value", () => {
    const issues = verdictIssues({
      nodes: [node("n_agent", "agent")],
      entries: { n_agent: malformedWhen() },
    })

    expect(issues).toEqual([
      {
        code: "V13",
        message: "output 'n_agent.out' declares unknown when \"sometimes\"",
        nodeId: "n_agent",
        portId: "out",
      },
    ])
  })

  it("reports a non-always output when the node produces no verdict", () => {
    const issues = verdictIssues({
      nodes: [node("n_or", "or")],
      entries: { n_or: gate("or", 2, { when: "blocking" }) },
    })

    expect(issues).toEqual([
      {
        code: "V13",
        message: "output 'n_or.out' is when:'blocking' but the node produces no verdict",
        nodeId: "n_or",
        portId: "out",
      },
    ])
  })

  it("treats a ported node without meta as producing no verdict", () => {
    const issues = verdictIssues({
      nodes: [node("n_or", "or")],
      entries: { n_or: portedNoMeta("blocking") },
    })

    expect(codes(issues)).toEqual(["V13"])
    expect(messages(issues)[0]).toBe(
      "output 'n_or.out' is when:'blocking' but the node produces no verdict",
    )
  })

  it("accepts non-always outputs with a verdict, always outputs and loop budgets", () => {
    const issues = verdictIssues({
      nodes: [node("n_task", "task"), node("n_other", "task")],
      entries: { n_task: source("md", { when: "clean", verdict: true }), n_other: source("md") },
      wires: [wire({ id: "w_loop", from: "n_a", to: "n_or", config: { maxCycles: 3 } })],
      loopWireIds: wired("w_loop"),
    })

    expect(issues).toEqual([])
  })

  it("skips nodes whose ports are unresolved", () => {
    const issues = verdictIssues({
      nodes: [node("n_agent", "agent")],
      entries: { n_agent: unported() },
    })

    expect(issues).toEqual([])
  })

  it("reports a maxCycles that is not an integer >= 1", () => {
    const issues = verdictIssues({
      wires: [
        wire({ id: "w_loop", from: "n_a", to: "n_or", config: { maxCycles: 0 } }),
        wire({ id: "w_half", from: "n_b", to: "n_or", config: { maxCycles: 1.5 } }),
      ],
      loopWireIds: wired("w_loop", "w_half"),
    })

    expect(messages(issues)).toEqual([
      "wire 'w_loop' maxCycles must be an integer >= 1 (got 0)",
      "wire 'w_half' maxCycles must be an integer >= 1 (got 1.5)",
    ])
  })

  it("reports maxCycles on a non-loop wire", () => {
    const issues = verdictIssues({
      wires: [wire({ id: "w_flat", from: "n_a", to: "n_or", config: { maxCycles: 3 } })],
    })

    expect(issues).toEqual([
      {
        code: "V13",
        message: "wire 'w_flat' carries maxCycles but is not a loop wire",
        wireId: "w_flat",
      },
    ])
  })
})
