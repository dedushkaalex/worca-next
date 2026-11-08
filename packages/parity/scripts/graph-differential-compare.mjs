// Canonical issue comparator for the graph differential (T1.13, issue #7).
//
// The harness compares two sinks per fixture row: baseline errors/warnings vs
// our port's. A row carries either the legacy implicit expectation (the code set
// the baseline reports for the implemented codes) or an OPTIONAL `expected`
// block that freezes the exact issues:
//
//   row      = [name, template, portOverrides?, expected?]
//   expected = { errors?: ExpectedIssue[], warnings?: ExpectedIssue[] }
//   ExpectedIssue = { code, message, nodeId?, wireId?, portId?, wireIds?,
//                     incomplete?, sessionId? }
//
// An omitted sink means "no issues in that sink". Message mode compares the
// documented fields only — order-insensitively (canonical sort) and ignoring
// transport-only fields such as our internal `level` — and requires BOTH the
// baseline (restricted to IMPLEMENTED codes) and our port to match the frozen
// block, so a drift of the old oracle itself is reported too. Without an
// `expected` block the legacy deduplicated code-set comparison is unchanged.

/** The issue fields the message contract compares; everything else is ignored. */
const COMPARED_FIELDS = [
  "code",
  "message",
  "nodeId",
  "wireId",
  "portId",
  "wireIds",
  "incomplete",
  "sessionId",
]

/** @typedef {{ code: string, message: string, nodeId?: unknown, wireId?: unknown, portId?: unknown, wireIds?: unknown, incomplete?: unknown, sessionId?: unknown, level?: unknown }} RawIssue */
/** One issue reduced to the compared fields; absent payloads normalize to null.
 *  @param {RawIssue} issue */
export const normalizeIssue = (issue) => {
  const source = issue ?? {}
  const normalized = {
    code: typeof source.code === "string" ? source.code : "",
    message: typeof source.message === "string" ? source.message : "",
    nodeId: source.nodeId ?? null,
    wireId: source.wireId ?? null,
    portId: source.portId ?? null,
    wireIds: Array.isArray(source.wireIds)
      ? [...new Set(source.wireIds.map((value) => `${value}`))].toSorted()
      : null,
    incomplete: source.incomplete === true,
    sessionId: source.sessionId ?? null,
  }

  return Object.fromEntries(COMPARED_FIELDS.map((key) => [key, normalized[key]]))
}

/** Order-insensitive multiset of normalized issues (duplicates are preserved).
 *  @param {readonly RawIssue[] | undefined} issues */
export const normalizeIssues = (issues) =>
  (Array.isArray(issues) ? issues : [])
    .map((issue) => normalizeIssue(issue))
    .toSorted((a, b) => {
      const left = JSON.stringify(a)
      const right = JSON.stringify(b)

      return left < right ? -1 : left > right ? 1 : 0
    })

const codeSet = (issues) =>
  [...new Set((Array.isArray(issues) ? issues : []).map((issue) => issue?.code))]
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((code) => `${code}`)

/** The baseline issues restricted to the codes the port implements.
 *  @param {readonly RawIssue[] | undefined} issues
 *  @param {ReadonlySet<string>} implemented */
const implementedIssues = (issues, implemented) =>
  (Array.isArray(issues) ? issues : []).filter((issue) => implemented.has(issue?.code))

const compareSink = (input) => {
  const { sink, expected, baseline, ours, implemented } = input

  if (expected === undefined) {
    // Legacy contract: the implemented-code set the baseline reports, compared
    // with every code our port reports (unimplemented baseline codes stay out).
    const baselineCodes = codeSet(implementedIssues(baseline[sink], implemented))
    const oursCodes = codeSet(ours[sink])

    return {
      ok: JSON.stringify(baselineCodes) === JSON.stringify(oursCodes),
      failures: [],
      baselineCodes,
      oursCodes,
    }
  }

  const frozen = normalizeIssues(expected[sink] ?? [])
  const actualBaseline = normalizeIssues(implementedIssues(baseline[sink], implemented))
  const actualOurs = normalizeIssues(ours[sink])
  const failures = []

  if (JSON.stringify(frozen) !== JSON.stringify(actualBaseline)) {
    failures.push(
      `${sink}: baseline drifted from the frozen expected — expected ${JSON.stringify(frozen)} baseline ${JSON.stringify(actualBaseline)}`,
    )
  }

  if (JSON.stringify(frozen) !== JSON.stringify(actualOurs)) {
    failures.push(
      `${sink}: ours mismatches the frozen expected — expected ${JSON.stringify(frozen)} ours ${JSON.stringify(actualOurs)}`,
    )
  }

  return {
    ok: failures.length === 0,
    failures,
    baselineCodes: codeSet(baseline[sink]),
    oursCodes: codeSet(ours[sink]),
  }
}

/**
 * Compare one row's two sinks. `expected === undefined` keeps the legacy
 * code-set contract; a present block compares codes + exact messages + payloads.
 */
export const compareRow = (input) => {
  const { expected, baseline, ours, implemented } = input

  if (expected === undefined) {
    const errors = compareSink({ sink: "errors", expected, baseline, ours, implemented })
    const warnings = compareSink({ sink: "warnings", expected, baseline, ours, implemented })

    return {
      mode: "codes",
      ok: errors.ok && warnings.ok,
      failures: [],
      baselineCodes: { errors: errors.baselineCodes, warnings: warnings.baselineCodes },
      oursCodes: { errors: errors.oursCodes, warnings: warnings.oursCodes },
    }
  }

  const errors = compareSink({ sink: "errors", expected, baseline, ours, implemented })
  const warnings = compareSink({ sink: "warnings", expected, baseline, ours, implemented })

  return {
    mode: "messages",
    ok: errors.ok && warnings.ok,
    failures: [...errors.failures, ...warnings.failures],
    baselineCodes: { errors: errors.baselineCodes, warnings: warnings.baselineCodes },
    oursCodes: { errors: errors.oursCodes, warnings: warnings.oursCodes },
  }
}

// ── Self-test: the comparator is a gate, so its own contract is testable. ──
const caseOf = (name, ok) => ({ name, ok })
/** Runs one row through the comparator; returns the pass boolean itself. */
const row = (expected, baselineIssues, oursIssues) =>
  compareRow({
    expected,
    baseline: { errors: baselineIssues, warnings: [] },
    ours: { errors: oursIssues, warnings: [] },
    implemented: new Set(["V3", "V8"]),
  }).ok
const issue = (extra = {}) => ({
  code: "V3",
  message: "agent node 'n_agent' must declare a key",
  nodeId: "n_agent",
  ...extra,
})
const wire = { code: "V8", message: "wire 'w1' type mismatch: json -> md", wireId: "w1" }
/** Runs the comparator over explicit two-sink inputs. */
const sinkRow = (expected, baseline, ours) =>
  compareRow({ expected, baseline, ours, implemented: new Set(["V3", "V8"]) }).ok

/** The comparator contract cases (module-level so the runner stays small). */
const SELF_TEST_CASES = [
  caseOf(
    "absent expected keeps the code-set contract",
    row(undefined, [issue()], [{ ...issue(), message: "renamed" }]),
  ),
  caseOf("absent expected still fails on a code difference", !row(undefined, [issue()], [])),
  caseOf(
    "absent expected ignores unimplemented baseline codes",
    row(undefined, [issue({ code: "V99" })], []),
  ),
  caseOf(
    "absent expected fails on an extra ours code",
    !row(undefined, [], [issue({ code: "V99" })]),
  ),
  caseOf("identical expected passes", row({ errors: [issue()] }, [issue()], [issue()])),
  caseOf(
    "order-insensitive issue lists pass",
    row({ errors: [issue(), wire] }, [wire, issue()], [issue(), wire]),
  ),
  caseOf(
    "a changed message fails",
    !row({ errors: [issue()] }, [issue()], [{ ...issue(), message: "renamed" }]),
  ),
  caseOf(
    "a missing nodeId fails",
    !row({ errors: [issue()] }, [issue()], [{ ...issue(), nodeId: undefined }]),
  ),
  caseOf("a missing issue fails", !row({ errors: [issue()] }, [issue()], [])),
  caseOf(
    "an extra issue fails",
    !row({ errors: [issue()] }, [issue()], [issue(), issue({ nodeId: "n_other" })]),
  ),
  caseOf(
    "incomplete payload is compared",
    !row(
      { errors: [issue({ incomplete: true })] },
      [issue({ incomplete: true })],
      [issue({ incomplete: false })],
    ),
  ),
  caseOf(
    "wireIds compare as a set",
    row(
      { errors: [issue({ wireIds: ["w2", "w1"] })] },
      [issue({ wireIds: ["w1", "w2"] })],
      [issue({ wireIds: ["w1", "w2"] })],
    ),
  ),
  caseOf(
    "different wireIds fail",
    !row(
      { errors: [issue({ wireIds: ["w1"] })] },
      [issue({ wireIds: ["w2"] })],
      [issue({ wireIds: ["w2"] })],
    ),
  ),
  caseOf(
    "an issue in the wrong sink fails",
    !row({ errors: [issue()], warnings: [] }, [issue()], []),
  ),
  caseOf(
    "baseline drift from the frozen expected fails",
    !row({ errors: [issue()] }, [{ ...issue(), message: "old" }], [issue()]),
  ),
  caseOf(
    "transport-only fields are ignored",
    row({ errors: [issue()] }, [issue({ level: "E" })], [issue({ level: "E" })]),
  ),
  caseOf(
    "sessionId payload is compared",
    !row(
      { errors: [issue({ sessionId: "s_aaaaaaa1" })] },
      [issue({ sessionId: "s_aaaaaaa1" })],
      [issue({ sessionId: null })],
    ),
  ),
  caseOf(
    "duplicate issues are significant on both sides",
    row({ errors: [issue(), issue()] }, [issue(), issue()], [issue(), issue()]),
  ),
  caseOf(
    "a duplicate-only frequency difference fails",
    !row({ errors: [issue()] }, [issue(), issue()], [issue(), issue()]),
  ),
  caseOf(
    "wireIds duplicate occurrences collapse to a set",
    row(
      { errors: [issue({ wireIds: ["w1", "w1", "w2"] })] },
      [issue({ wireIds: ["w1", "w2"] })],
      [issue({ wireIds: ["w1", "w2"] })],
    ),
  ),
  caseOf(
    "a warnings message mismatch fails",
    !sinkRow(
      { warnings: [issue()] },
      { errors: [], warnings: [issue()] },
      { errors: [], warnings: [{ ...issue(), message: "renamed" }] },
    ),
  ),
  caseOf(
    "warnings drift from the frozen expected fails",
    !sinkRow(
      { warnings: [issue()] },
      { errors: [], warnings: [{ ...issue(), message: "old" }] },
      { errors: [], warnings: [issue()] },
    ),
  ),
  caseOf(
    "warnings in the right sink pass",
    sinkRow(
      { warnings: [issue()] },
      { errors: [], warnings: [issue()] },
      { errors: [], warnings: [issue()] },
    ),
  ),
]

/** Runs the comparator contract cases; returns { total, passed, failures }. */
export const runSelfTest = () => {
  const failures = SELF_TEST_CASES.filter((entry) => entry.ok !== true)

  return {
    total: SELF_TEST_CASES.length,
    passed: SELF_TEST_CASES.length - failures.length,
    failures,
  }
}
