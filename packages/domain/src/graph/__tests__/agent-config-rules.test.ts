import { describe, expect, it } from "vitest"
import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { checkAgentConfig, checkOnExhausted } from "../agent-config-rules.ts"
import type { Issue, PortsResolution } from "../types.ts"
import { collect, messages, node, wire } from "./flow-fixtures.ts"

const agentPorts: PortsResolution = {
  known: true,
  ported: true,
  inputs: [
    { id: "request", type: "md", required: true },
    { id: "context", type: "md" },
  ],
  outputs: [
    { id: "plan", type: "md" },
    { id: "report", type: "json" },
  ],
  meta: {},
}

const defaultEntries: Readonly<Record<string, PortsResolution>> = { n_agent: agentPorts }

const portsOf = (entries: Readonly<Record<string, PortsResolution>>) => (id: string) => entries[id]

const configIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries?: Readonly<Record<string, PortsResolution>>
}): Issue[] =>
  collect((add) => {
    checkAgentConfig({ nodes: input.nodes, portsOf: portsOf(input.entries ?? defaultEntries) }, add)
  })

const badConfig = (config: Readonly<Record<string, unknown>>): string[] =>
  messages(configIssues({ nodes: [node("n_agent", "agent", config)] }))

const unresolvedConfig = (config: Readonly<Record<string, unknown>>): string[] =>
  messages(configIssues({ nodes: [node("n_agent", "agent", config)], entries: {} }))

/** A raw template is decoded with `config` only when it is an object; build the malformed case. */
const malformedConfig = (config: unknown): GraphNode => {
  const result: GraphNode = { id: "n_malformed_config", kind: "agent", x: 0, y: 0 }

  Reflect.set(result, "config", config)

  return result
}

const exhausted = (input: {
  readonly wires: readonly GraphWire[]
  readonly loopWireIds?: ReadonlySet<string>
}): string[] =>
  messages(
    collect((add) => {
      checkOnExhausted(
        { wires: input.wires, loopWireIds: input.loopWireIds ?? new Set<string>() },
        add,
      )
    }),
  )

describe("checkAgentConfig (V23)", () => {
  it("accepts a fully valid agent config", () => {
    const issues = configIssues({
      nodes: [
        node("n_agent", "agent", {
          approve: {
            kind: "plan",
            port: "plan",
            check: "criteria",
            agreed: "request",
            coverage: "context",
            decisions: "report",
          },
          maxQuestions: 8,
          promptHints: "keep it short",
          timeLimitMinutes: 0.5,
          idleLimitMinutes: 1440,
          verdictOptional: true,
        }),
      ],
    })

    expect(issues).toEqual([])
  })

  it("reports a malformed approve shape", () => {
    const bad = (approve: unknown) => badConfig({ approve })
    const shape = "node 'n_agent' config.approve must be { kind: 'plan', port: '<output port>' }"

    expect(bad(true)).toEqual([shape])
    expect(bad({ kind: "review", port: "plan" })).toEqual([shape])
    expect(bad({ kind: "plan" })).toEqual([shape])
    expect(bad({ kind: "plan", port: "" })).toEqual([shape])
  })

  it("reports an approve port that is not an md output", () => {
    expect(badConfig({ approve: { kind: "plan", port: "report" } })).toEqual([
      "node 'n_agent' config.approve.port 'report' is not an md output of this agent",
    ])
  })

  it("reports approve unknown keys and a bad check", () => {
    expect(
      badConfig({ approve: { kind: "plan", port: "plan", bogus: 1, mystery: 2, check: "review" } }),
    ).toEqual([
      "node 'n_agent' config.approve has unknown key(s): bogus, mystery",
      "node 'n_agent' config.approve.check must be 'criteria'",
    ])
    expect(badConfig({ approve: { kind: "plan", port: "plan", check: 5 } })).toEqual([
      "node 'n_agent' config.approve.check must be 'criteria'",
    ])
  })

  it("reports agreed and coverage that do not name an md input", () => {
    expect(badConfig({ approve: { kind: "plan", port: "plan", agreed: 5 } })).toEqual([
      "node 'n_agent' config.approve.agreed must name an md input",
    ])
    expect(badConfig({ approve: { kind: "plan", port: "plan", coverage: "" } })).toEqual([
      "node 'n_agent' config.approve.coverage must name an md input",
    ])
    expect(badConfig({ approve: { kind: "plan", port: "plan", agreed: "report" } })).toEqual([
      "node 'n_agent' config.approve.agreed 'report' is not an md input of this agent",
    ])
  })

  it("reports decisions that do not name a json output", () => {
    expect(badConfig({ approve: { kind: "plan", port: "plan", decisions: 5 } })).toEqual([
      "node 'n_agent' config.approve.decisions must name a json output",
    ])
    expect(badConfig({ approve: { kind: "plan", port: "plan", decisions: "plan" } })).toEqual([
      "node 'n_agent' config.approve.decisions 'plan' is not a json output of this agent",
    ])
  })

  it("skips approve port checks when ports are unresolved", () => {
    expect(
      unresolvedConfig({
        approve: { kind: "plan", port: "ghost", agreed: "ghost", decisions: "ghost" },
      }),
    ).toEqual([])
  })

  it("reports a maxQuestions outside 1..8", () => {
    const message = "node 'n_agent' config.maxQuestions must be an integer from 1 to 8"

    expect(badConfig({ maxQuestions: 0 })).toEqual([message])
    expect(badConfig({ maxQuestions: 9 })).toEqual([message])
    expect(badConfig({ maxQuestions: 1.5 })).toEqual([message])
    expect(badConfig({ maxQuestions: "3" })).toEqual([message])
  })

  it("reports a non-string promptHints", () => {
    expect(badConfig({ promptHints: 42 })).toEqual([
      "node 'n_agent' config.promptHints must be a string",
    ])
  })

  it("reports node minute limits outside (0, 1440]", () => {
    const message = (key: string) =>
      `node 'n_agent' config.${key} must be a number of minutes above 0 and at most 1440`

    expect(badConfig({ timeLimitMinutes: 0 })).toEqual([message("timeLimitMinutes")])
    expect(badConfig({ idleLimitMinutes: 1441 })).toEqual([message("idleLimitMinutes")])
    expect(badConfig({ timeLimitMinutes: Number.POSITIVE_INFINITY })).toEqual([
      message("timeLimitMinutes"),
    ])
    expect(badConfig({ idleLimitMinutes: "30" })).toEqual([message("idleLimitMinutes")])
  })

  it("reports a non-boolean verdictOptional", () => {
    expect(badConfig({ verdictOptional: "yes" })).toEqual([
      "node 'n_agent' config.verdictOptional must be true or false",
    ])
    expect(badConfig({ verdictOptional: null })).toEqual([
      "node 'n_agent' config.verdictOptional must be true or false",
    ])
  })

  it("ignores non-agent nodes, a missing config and a non-object config", () => {
    const issues = configIssues({
      nodes: [
        node("n_task", "task", { approve: true, maxQuestions: 0 }),
        node("n_agent", "agent"),
        malformedConfig("not an object"),
      ],
    })

    expect(issues).toEqual([])
  })
})

describe("checkOnExhausted (V24)", () => {
  it("accepts clean and gate on loop wires", () => {
    expect(
      exhausted({
        wires: [
          wire({ id: "w_clean", from: "n_a", to: "n_b", config: { onExhausted: "clean" } }),
          wire({ id: "w_gate", from: "n_a", to: "n_b", config: { onExhausted: "gate" } }),
        ],
        loopWireIds: new Set(["w_clean", "w_gate"]),
      }),
    ).toEqual([])
  })

  it("reports an invalid onExhausted mode", () => {
    expect(
      exhausted({
        wires: [wire({ id: "w_1", from: "n_a", to: "n_b", config: { onExhausted: "hold" } })],
        loopWireIds: new Set(["w_1"]),
      }),
    ).toEqual(["wire 'w_1' onExhausted must be 'clean' or 'gate' (got \"hold\")"])
  })

  it("reports onExhausted on a non-loop wire", () => {
    expect(
      exhausted({
        wires: [wire({ id: "w_1", from: "n_a", to: "n_b", config: { onExhausted: "clean" } })],
      }),
    ).toEqual(["wire 'w_1' carries onExhausted but is not a loop wire"])
  })

  it("reports both a bad mode and a non-loop wire", () => {
    expect(
      exhausted({
        wires: [wire({ id: "w_1", from: "n_a", to: "n_b", config: { onExhausted: 5 } })],
      }),
    ).toEqual([
      "wire 'w_1' onExhausted must be 'clean' or 'gate' (got 5)",
      "wire 'w_1' carries onExhausted but is not a loop wire",
    ])
  })

  it("ignores wires without onExhausted", () => {
    expect(
      exhausted({
        wires: [wire({ id: "w_1", from: "n_a", to: "n_b", config: { maxCycles: 3 } })],
        loopWireIds: new Set(["w_1"]),
      }),
    ).toEqual([])
  })
})
