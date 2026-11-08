import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { inspectGraph } from "../application/workflows.ts"

/** A tiny registry stub for the validator's `portsFn` seam (engine/script
 *  sidecars land with the engine work). Two ported nodes form a live cycle with
 *  no blocking-source edge — exactly V10's case, which cannot be produced from
 *  the wire alone without port resolution. */
const portsFn = (nodeId: string) => {
  if (nodeId === "n_task" || nodeId === "n_agent") {
    return {
      known: true,
      ported: true,
      inputs: [{ id: "in1", type: "md" as const }],
      outputs: [{ id: "out", type: "md" as const, when: "always" as const }],
    }
  }

  if (nodeId === "n_end") {
    return { known: true, ported: true, inputs: [{ id: "in1", type: "md" as const }], outputs: [] }
  }

  return null
}

const CYCLE_GRAPH = {
  version: 2,
  nodes: [
    { id: "n_task", kind: "task", x: 0, y: 0 },
    { id: "n_agent", kind: "agent", key: "bot", x: 1, y: 1 },
    { id: "n_end", kind: "end", x: 2, y: 2 },
  ],
  wires: [
    { id: "w1", from: { node: "n_task", port: "out" }, to: { node: "n_agent", port: "in1" } },
    { id: "w2", from: { node: "n_agent", port: "out" }, to: { node: "n_task", port: "in1" } },
  ],
}

const hasIssue = (issues: ReadonlyArray<{ readonly code: string }>, code: string): boolean =>
  issues.some((issue) => issue.code === code)

it.effect("V10 is reachable through the application validator with a ports registry", () =>
  Effect.sync(() => {
    const inspected = inspectGraph(CYCLE_GRAPH, portsFn)

    assert.isFalse(inspected.validation.ok)
    assert.isTrue(hasIssue(inspected.validation.errors, "V10"))
  }),
)
