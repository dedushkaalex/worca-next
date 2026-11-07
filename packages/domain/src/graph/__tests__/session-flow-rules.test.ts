import { describe, expect, it } from "vitest"
import {
  checkSessionConsecutive,
  checkSessionFansOut,
  checkSessionLoopCrossing,
} from "../session-rules.ts"
import {
  SID,
  chainPorts,
  collect,
  connectedPair,
  derived,
  node,
  port,
  ports,
  seededPair,
  wire,
} from "./session-fixtures.ts"

describe("checkSessionConsecutive (V27)", () => {
  it("reports members that are not wired together inside the session", () => {
    const input = seededPair()
    const issues = collect((add) => {
      checkSessionConsecutive(input, add)
    })

    expect(issues).toEqual([
      {
        code: "V27",
        message: `session '${SID}' is not consecutive — 'n_a' and 'n_b' are not wired together inside it`,
        nodeId: "n_a",
        sessionId: SID,
      },
    ])
  })

  it("reports an outside card that runs between two connected members", () => {
    const input = derived({
      nodes: [
        node("n_a", "agent", { session: SID }),
        node("n_b", "agent", { session: SID }),
        node("n_c", "agent"),
      ],
      wires: [
        wire({ id: "w1", from: "n_a", to: "n_b" }),
        wire({ id: "w2", from: "n_a", to: "n_c" }),
        wire({ id: "w3", from: "n_c", to: "n_b", toPort: "in2" }),
      ],
      entries: {
        n_a: ports({ outputs: [port("out", "md")] }),
        n_b: ports({ inputs: [port("in", "md"), port("in2", "md")] }),
        n_c: chainPorts(),
      },
    })
    const issues = collect((add) => {
      checkSessionConsecutive(input, add)
    })

    expect(issues).toEqual([
      {
        code: "V27",
        message: `session '${SID}' is not consecutive — 'n_c' runs between 'n_a' and 'n_b' but is outside the session`,
        nodeId: "n_a",
        sessionId: SID,
      },
    ])
  })

  it("is silent for a consecutive pair", () => {
    const input = connectedPair()
    const issues = collect((add) => {
      checkSessionConsecutive(input, add)
    })

    expect(issues).toEqual([])
  })
})

describe("checkSessionLoopCrossing (V28)", () => {
  const crossed = () =>
    derived({
      nodes: [
        node("n_a", "agent", { session: SID }),
        node("n_b", "agent", { session: SID }),
        node("n_c", "agent"),
      ],
      wires: [
        wire({ id: "w1", from: "n_a", to: "n_b" }),
        wire({ id: "w2", from: "n_b", to: "n_c" }),
        wire({ id: "w3", from: "n_c", to: "n_b", toPort: "back" }),
      ],
      entries: {
        n_a: ports({ outputs: [port("out", "md")] }),
        n_b: ports({
          inputs: [port("in", "md"), port("back", "md", { loop: true })],
          outputs: [port("out", "md", { when: "blocking" })],
        }),
        n_c: ports({
          inputs: [port("in", "md", { loop: true })],
          outputs: [port("out", "md", { when: "blocking" })],
        }),
      },
    })

  it("warns about a loop wire that runs an outside step between the members", () => {
    const input = crossed()
    const issues = collect((add) => {
      checkSessionLoopCrossing(
        { wires: input.wires, nodeById: input.loops.nodeById, sessions: input.sessions },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V28",
        message: `loop wire 'w3' runs 'n_c' outside session '${SID}' — the session waits for it`,
        nodeId: "n_b",
        sessionId: SID,
      },
    ])
  })

  it("is silent when no loop wire crosses the session boundary", () => {
    const input = connectedPair()
    const issues = collect((add) => {
      checkSessionLoopCrossing(
        { wires: input.wires, nodeById: input.loops.nodeById, sessions: input.sessions },
        add,
      )
    })

    expect(issues).toEqual([])
  })
})

describe("checkSessionFansOut (V29)", () => {
  it("warns for a wired ×N input on a member", () => {
    const input = derived({
      nodes: [
        node("n_src", "script"),
        node("n_a", "agent", { session: SID }),
        node("n_b", "agent", { session: SID }),
      ],
      wires: [
        wire({ id: "w1", from: "n_src", to: "n_b", fromPort: "report", toPort: "task" }),
        wire({ id: "w2", from: "n_b", to: "n_a" }),
      ],
      entries: {
        n_src: ports({ outputs: [port("report", "json")] }),
        n_b: ports({
          inputs: [port("task", "json", { expands: true })],
          outputs: [port("out", "md")],
        }),
        n_a: chainPorts(),
      },
    })
    const issues = collect((add) => {
      checkSessionFansOut(
        {
          portsOf: input.portsOf,
          wiredInputs: input.wiredInputs,
          nodeById: input.loops.nodeById,
          sessions: input.sessions,
        },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V29",
        message: `node 'n_b' fans out ×N in session '${SID}' — its tasks run outside the session; fix rounds run inside`,
        nodeId: "n_b",
        sessionId: SID,
      },
    ])
  })

  it("warns for a member with a valid role review", () => {
    const roleReview = {
      target: "plan",
      sink: "refiner",
      roles: [{ key: "alpha", label: "Alpha" }],
    }
    const input = derived({
      nodes: [
        node("n_a", "agent", { session: SID, roleReview }),
        node("n_b", "agent", { session: SID }),
      ],
      wires: [wire({ id: "w1", from: "n_a", to: "n_b" })],
      entries: { n_a: ports({ outputs: [port("out", "md")] }), n_b: chainPorts() },
    })
    const issues = collect((add) => {
      checkSessionFansOut(
        {
          portsOf: input.portsOf,
          wiredInputs: input.wiredInputs,
          nodeById: input.loops.nodeById,
          sessions: input.sessions,
        },
        add,
      )
    })

    expect(issues).toEqual([
      {
        code: "V29",
        message: `node 'n_a' fans out ×N in session '${SID}' — its tasks run outside the session; fix rounds run inside`,
        nodeId: "n_a",
        sessionId: SID,
      },
    ])
  })

  it("stays silent for an invalid roleReview (V31 owns it)", () => {
    const input = derived({
      nodes: [
        node("n_a", "agent", { session: SID, roleReview: { target: "x" } }),
        node("n_b", "agent", { session: SID }),
      ],
      wires: [wire({ id: "w1", from: "n_a", to: "n_b" })],
      entries: { n_a: ports({ outputs: [port("out", "md")] }), n_b: chainPorts() },
    })
    const issues = collect((add) => {
      checkSessionFansOut(
        {
          portsOf: input.portsOf,
          wiredInputs: input.wiredInputs,
          nodeById: input.loops.nodeById,
          sessions: input.sessions,
        },
        add,
      )
    })

    expect(issues).toEqual([])
  })

  it("is silent without fan-out or role reviews", () => {
    const input = connectedPair()
    const issues = collect((add) => {
      checkSessionFansOut(
        {
          portsOf: input.portsOf,
          wiredInputs: input.wiredInputs,
          nodeById: input.loops.nodeById,
          sessions: input.sessions,
        },
        add,
      )
    })

    expect(issues).toEqual([])
  })
})
