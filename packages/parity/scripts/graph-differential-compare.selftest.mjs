// Contract self-test for the graph differential comparator (T1.13, issue #7).
// Kept out of the gate module so the comparator stays comparison-only; needs no
// legacy checkout, so it also runs standalone: `pnpm parity:graph --self-test`.
import { compareRow } from "./graph-differential-compare.mjs"

const IMPLEMENTED = new Set(["V3", "V8"])
/** @typedef {{ ok: boolean, failures: readonly string[] }} CompareResult */
const issue = (extra = {}) => ({
  code: "V3",
  message: "agent node 'n_agent' must declare a key",
  nodeId: "n_agent",
  ...extra,
})
const wire = { code: "V8", message: "wire 'w1' type mismatch: json -> md", wireId: "w1" }
/** @returns {CompareResult} */
const compare = (expected, baseline, ours) =>
  compareRow({ expected, baseline, ours, implemented: IMPLEMENTED })
/** @returns {CompareResult} */
const row = (expected, baselineErrors, oursErrors) =>
  compare(expected, { errors: baselineErrors, warnings: [] }, { errors: oursErrors, warnings: [] })
const caseOf = (name, result, expected) => ({
  name,
  ok: expected,
  failures: result.failures,
})
/** @param {CompareResult} result */
const pass = (name, result) => caseOf(name, result, result.ok)
/** @param {CompareResult} result */
const fail = (name, result) => caseOf(name, result, !result.ok)
/** @param {CompareResult} result @param {string} token */
const complains = (name, result, token) =>
  caseOf(name, result, !result.ok && result.failures.some((failure) => failure.includes(token)))

/** The comparator contract cases (module-level so the runner stays small).
 *  @type {Array<{ name: string, ok: boolean, failures: readonly string[] }>} */
const CONTRACT_CASES = [
  pass(
    "absent expected keeps the code-set contract",
    row(undefined, [issue()], [{ ...issue(), message: "renamed" }]),
  ),
  fail("absent expected still fails on a code difference", row(undefined, [issue()], [])),
  pass(
    "a null expected keeps the code-set contract",
    row(null, [issue()], [{ ...issue(), message: "renamed" }]),
  ),
  fail("a null expected still fails on a code difference", row(null, [issue()], [])),
  pass(
    "absent expected ignores unimplemented baseline codes",
    row(undefined, [issue({ code: "V99" })], []),
  ),
  fail("absent expected fails on an extra ours code", row(undefined, [], [issue({ code: "V99" })])),
  pass("identical expected passes", row({ errors: [issue()] }, [issue()], [issue()])),
  pass(
    "order-insensitive issue lists pass",
    row({ errors: [issue(), wire] }, [wire, issue()], [issue(), wire]),
  ),
  complains(
    "a changed message is reported as missing",
    row({ errors: [issue()] }, [issue()], [{ ...issue(), message: "renamed" }]),
    "missing",
  ),
  complains(
    "a changed message is reported as extra",
    row({ errors: [issue()] }, [issue()], [{ ...issue(), message: "renamed" }]),
    "extra",
  ),
  fail(
    "a missing nodeId fails",
    row({ errors: [issue()] }, [issue()], [{ ...issue(), nodeId: undefined }]),
  ),
  complains(
    "a missing issue is reported as missing",
    row({ errors: [issue()] }, [issue()], []),
    "missing",
  ),
  complains(
    "an extra issue is reported as extra",
    row({ errors: [issue()] }, [issue()], [issue(), issue({ nodeId: "n_other" })]),
    "extra",
  ),
  fail(
    "incomplete payload is compared",
    row(
      { errors: [issue({ incomplete: true })] },
      [issue({ incomplete: true })],
      [issue({ incomplete: false })],
    ),
  ),
  pass(
    "absent incomplete normalizes like false",
    row({ errors: [issue()] }, [issue()], [issue({ incomplete: false })]),
  ),
  pass(
    "duplicate issues are significant on both sides",
    row({ errors: [issue(), issue()] }, [issue(), issue()], [issue(), issue()]),
  ),
  fail(
    "an ours-side duplicate frequency difference fails",
    row({ errors: [issue()] }, [issue()], [issue(), issue()]),
  ),
  fail(
    "a baseline-side duplicate frequency difference fails",
    row({ errors: [issue()] }, [issue(), issue()], [issue()]),
  ),
  pass(
    "wireIds collapse duplicate occurrences to a set",
    row(
      { errors: [issue({ wireIds: ["w1", "w1", "w2"] })] },
      [issue({ wireIds: ["w1", "w2"] })],
      [issue({ wireIds: ["w1", "w2"] })],
    ),
  ),
  pass(
    "an empty wireIds array normalizes like an absent one",
    row({ errors: [issue({ wireIds: [] })] }, [issue()], [issue()]),
  ),
  fail(
    "different wireIds fail",
    row(
      { errors: [issue({ wireIds: ["w1"] })] },
      [issue({ wireIds: ["w2"] })],
      [issue({ wireIds: ["w2"] })],
    ),
  ),
  fail(
    "a portId difference fails",
    row(
      { errors: [issue({ portId: "p1" })] },
      [issue({ portId: "p1" })],
      [issue({ portId: "p2" })],
    ),
  ),
  fail(
    "an absent wireId is significant",
    row({ errors: [issue({ wireId: "w1" })] }, [issue({ wireId: "w1" })], [issue()]),
  ),
  fail(
    "an issue in the wrong sink fails",
    compare(
      { errors: [], warnings: [issue()] },
      { errors: [], warnings: [issue()] },
      { errors: [issue()], warnings: [] },
    ),
  ),
  pass(
    "warnings in the right sink pass",
    compare(
      { warnings: [issue()] },
      { errors: [], warnings: [issue()] },
      { errors: [], warnings: [issue()] },
    ),
  ),
  fail(
    "a warnings message mismatch fails",
    compare(
      { warnings: [issue()] },
      { errors: [], warnings: [issue()] },
      { errors: [], warnings: [{ ...issue(), message: "renamed" }] },
    ),
  ),
  fail(
    "warnings drift from the frozen expected fails",
    compare(
      { warnings: [issue()] },
      { errors: [], warnings: [{ ...issue(), message: "old" }] },
      { errors: [], warnings: [issue()] },
    ),
  ),
  fail(
    "baseline drift from the frozen expected fails",
    row({ errors: [issue()] }, [{ ...issue(), message: "old" }], [issue()]),
  ),
  complains(
    "baseline drift wording names the sink",
    row({ errors: [issue()] }, [{ ...issue(), message: "old" }], [issue()]),
    "baseline errors",
  ),
  pass(
    "transport-only fields are ignored",
    row({ errors: [issue()] }, [issue({ level: "E" })], [issue({ level: "E" })]),
  ),
  fail(
    "sessionId payload is compared",
    row(
      { errors: [issue({ sessionId: "s_aaaaaaa1" })] },
      [issue({ sessionId: "s_aaaaaaa1" })],
      [issue({ sessionId: null })],
    ),
  ),
  pass(
    "message mode filters the baseline through IMPLEMENTED",
    row({ errors: [issue()] }, [issue(), issue({ code: "V99", message: "future" })], [issue()]),
  ),
  fail(
    "freezing an unimplemented code fails as baseline drift",
    row(
      { errors: [issue({ code: "V99", message: "future" })] },
      [issue({ code: "V99", message: "future" })],
      [],
    ),
  ),
]

/** Runs the comparator contract cases; returns { total, passed, failures }. */
export const runSelfTest = () => {
  const failures = CONTRACT_CASES.filter((entry) => !entry.ok)

  return {
    total: CONTRACT_CASES.length,
    passed: CONTRACT_CASES.length - failures.length,
    failures,
  }
}
