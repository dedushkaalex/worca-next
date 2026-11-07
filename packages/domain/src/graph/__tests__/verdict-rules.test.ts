import { describe, expect, it } from "vitest"
import {
  codes,
  gate,
  malformedWhen,
  messages,
  node,
  portedNoMeta,
  source,
  unported,
  verdictIssues,
  wire,
  wired,
} from "./flow-fixtures.ts"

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
