// Ask-block parity rows (T1.6b). Kept beside the differential probe because the
// probe's 300-line scripts cap leaves no room for the fixture corpus; the
// shape-valid form is the same file the domain tests use, so the two cannot
// drift.
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const repoRoot = resolve(import.meta.dirname, "../../..")
const askFixture = await import(
  pathToFileURL(resolve(repoRoot, "packages/domain/src/graph/__tests__/agent-meta-ask-fixture.ts"))
)
const contracts = await import(pathToFileURL(resolve(repoRoot, "packages/contracts/src/forms.ts")))

export const VALID_FORM = askFixture.VALID_FORM
const { nestTo } = askFixture

/** The block wrapper (`{forms:{pick:...}}`) adds three levels above the chain:
 *  `nestTo(maxJsonDepth - 3)` reaches exactly the limit (depth 256) and one
 *  more level is over it. Derived from the contract so moving the constant
 *  moves the rows with it. */
const AT_LIMIT_DEPTH = contracts.ASK_BLOCK_LIMITS.maxJsonDepth - 3
const DEEP_AT_LIMIT = nestTo(AT_LIMIT_DEPTH)
const DEEP_PAST_LIMIT = nestTo(AT_LIMIT_DEPTH + 1)

export const ASK_CASES = (meta) => {
  const nineForms = Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => [`f${index}`, VALID_FORM]),
  )

  const withoutExample = Object.fromEntries(
    Object.entries(VALID_FORM).filter(([key]) => key !== "example"),
  )

  return [
    ["ask valid form", meta({ ask: { forms: { pick: VALID_FORM } } })],
    ["ask form without example", meta({ ask: { forms: { pick: withoutExample } } })],
    [
      "ask huge integer version",
      meta({ ask: { forms: { pick: { ...VALID_FORM, version: 1e21 } } } }),
    ],
    ["ask fractional version", meta({ ask: { forms: { pick: { ...VALID_FORM, version: 1.5 } } } })],
    ["ask with core meta error", meta({ key: "BAD KEY", ask: { forms: { bad: 42 } } })],
    ["ask dropped form", meta({ ask: { forms: { bad: 42 } } })],
    ["ask mixed forms", meta({ ask: { forms: { bad: 42, pick: VALID_FORM } } })],
    ["ask non-object block", meta({ ask: "nope" })],
    ["ask too many forms", meta({ ask: { forms: nineForms } })],
    ["ask depth at limit", meta({ ask: { forms: { pick: DEEP_AT_LIMIT } } })],
    ["ask depth one past limit", meta({ ask: { forms: { pick: DEEP_PAST_LIMIT } } })],
    ["ask byte limit", meta({ ask: { forms: { pick: { title: "Ж".repeat(40000) } } } })],
    ["ask object without forms", meta({ ask: { futureFlag: true } })],
    [
      "ask depth limit with extras",
      meta({ ask: { forms: { pick: DEEP_PAST_LIMIT }, futureFlag: true } }),
    ],
    ["ask empty forms block", meta({ ask: { forms: {} } })],
    [
      "ask extras with surviving form (known divergence)",
      meta({ ask: { forms: { pick: VALID_FORM }, futureFlag: true } }),
    ],
    [
      "ask layout-invalid form (known divergence)",
      meta({ ask: { forms: { pick: { ...VALID_FORM, layout: [{ widget: "nope" }] } } } }),
    ],
    ["ask invalid shape", meta({ ask: { forms: { bad: { version: 0, title: "" } } } })],
    [
      "ask cap over survivors",
      meta({
        ask: {
          forms: {
            bad0: 42,
            bad1: 42,
            bad2: 42,
            ...Object.fromEntries(
              Array.from({ length: 9 }, (_, index) => [`f${index}`, VALID_FORM]),
            ),
          },
        },
      }),
    ],
  ]
}
