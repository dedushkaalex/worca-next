import { describe, expect, it } from "vitest"
import { checkSessionIds, checkSessionSettings, checkSessionSizes } from "../session-rules.ts"
import { OTHER_SID, SID, collect, node, spec } from "./session-fixtures.ts"

describe("checkSessionIds (V25)", () => {
  it("reports a malformed id, a script member and a flow-card member", () => {
    const nodes = [
      node("n_bad", "agent", { session: "nope" }),
      node("n_script", "script", { session: SID }),
      node("n_and", "and", { session: SID }),
    ]
    const issues = collect((add) => {
      checkSessionIds({ nodes }, add)
    })

    expect(issues).toEqual([
      {
        code: "V25",
        message: "node 'n_bad' config.session must be an id like 's_k3f9a2b1' (got \"nope\")",
        nodeId: "n_bad",
        sessionId: null,
      },
      {
        code: "V25",
        message: `script node 'n_script' cannot join session '${SID}' — only agent steps can run in a session`,
        nodeId: "n_script",
        sessionId: null,
      },
      {
        code: "V25",
        message: `and node 'n_and' cannot join session '${SID}' — flow cards ride along, they are never members`,
        nodeId: "n_and",
        sessionId: null,
      },
    ])
  })

  it("accepts an agent member, an absent session and a chat-op null", () => {
    const nodes = [
      node("n_agent", "agent", { session: SID }),
      node("n_plain", "agent"),
      node("n_null", "agent", { session: null }),
    ]
    const issues = collect((add) => {
      checkSessionIds({ nodes }, add)
    })

    expect(issues).toEqual([])
  })
})

describe("checkSessionSizes (V26)", () => {
  it("reports more than four steps as an error and a lone step as a warning", () => {
    const sessions = [spec(SID, ["n_a", "n_b", "n_c", "n_d", "n_e"]), spec(OTHER_SID, ["n_one"])]
    const issues = collect((add) => {
      checkSessionSizes({ sessions }, add)
    })

    expect(issues).toEqual([
      {
        code: "V26",
        message: `session '${SID}' has 5 steps — a session holds 2 to 4`,
        nodeId: "n_a",
        sessionId: SID,
      },
      {
        code: "V26",
        message: `session '${OTHER_SID}' has one step ('n_one') — it runs as its own session`,
        nodeId: "n_one",
        sessionId: OTHER_SID,
      },
    ])
  })

  it("is silent for two to four steps", () => {
    const sessions = [spec(SID, ["n_a", "n_b"]), spec(OTHER_SID, ["n_c", "n_d", "n_e"])]
    const issues = collect((add) => {
      checkSessionSizes({ sessions }, add)
    })

    expect(issues).toEqual([])
  })
})

describe("checkSessionSettings (V30)", () => {
  it("reports a bad mode, label, host model and host effort", () => {
    const sessions = [spec(SID, ["n_a", "n_b"])]
    const settings = { [SID]: { mode: "sometimes", label: "", hostModel: "  ", hostEffort: 5 } }
    const issues = collect((add) => {
      checkSessionSettings({ sessions, settings }, add)
    })

    expect(issues).toEqual([
      {
        code: "V30",
        message: `session '${SID}' mode must be 'subagents' or 'shared' (got "sometimes")`,
        nodeId: "n_a",
        sessionId: SID,
      },
      {
        code: "V30",
        message: `session '${SID}' label must be 1 to 60 characters with no control characters`,
        nodeId: "n_a",
        sessionId: SID,
      },
      {
        code: "V30",
        message: `session '${SID}' hostModel must be a non-empty string`,
        nodeId: "n_a",
        sessionId: SID,
      },
      {
        code: "V30",
        message: `session '${SID}' hostEffort must be a non-empty string`,
        nodeId: "n_a",
        sessionId: SID,
      },
    ])
  })

  it("accepts valid settings and reports a control-character label", () => {
    const sessions = [spec(SID, ["n_a", "n_b"]), spec(OTHER_SID, ["n_c", "n_d"])]
    const settings = {
      [SID]: { label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" },
      [OTHER_SID]: { label: "bad\u0007label" },
    }
    const issues = collect((add) => {
      checkSessionSettings({ sessions, settings }, add)
    })

    expect(issues).toEqual([
      {
        code: "V30",
        message: `session '${OTHER_SID}' label must be 1 to 60 characters with no control characters`,
        nodeId: "n_c",
        sessionId: OTHER_SID,
      },
    ])
  })
})
