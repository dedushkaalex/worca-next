import type { NodeKind } from "./graph.ts"

/** Known node `config` keys per kind (V17). Mirrors the baseline validator's
 *  table exactly: a key outside this set is preserved and ignored, never
 *  stripped, and the validator warns about it. */
export const KNOWN_NODE_CONFIG: Readonly<Record<NodeKind, ReadonlySet<string>>> = Object.freeze({
  agent: Object.freeze(
    new Set([
      "model",
      "effort",
      "fanOut",
      "askQuestions",
      "awaitAll",
      "subagentModel",
      "subagentEffort",
      "approve",
      "maxQuestions",
      "promptHints",
      "roleReview",
      "timeLimitMinutes",
      "idleLimitMinutes",
      "verdictOptional",
      "session",
      "extraInputs",
    ]),
  ),
  script: Object.freeze(
    new Set(["params", "ports", "timeoutMs", "awaitAll", "mock", "paramsPort"]),
  ),
  task: Object.freeze(new Set(["planStoreSeed"])),
  and: Object.freeze(new Set(["arity"])),
  or: Object.freeze(new Set(["arity"])),
  combine: Object.freeze(new Set(["arity"])),
  end: Object.freeze(new Set<string>()),
})

/** Known wire `config` keys (V17). `maxCycles`/`onExhausted` are the loop budget. */
export const KNOWN_WIRE_CONFIG: ReadonlySet<string> = Object.freeze(
  new Set(["maxCycles", "onExhausted"]),
)
