// Canonical issue comparator for the graph differential (T1.13, issue #7).
//
// A fixture row freezes either the legacy implicit expectation (the code set the
// baseline reports for the implemented codes) or an OPTIONAL `expected` block:
//
//   row      = [name, template, portOverrides?, expected?]
//   expected = { errors?: ExpectedIssue[], warnings?: ExpectedIssue[] }
//   ExpectedIssue = { code, message, nodeId?, wireId?, portId?, wireIds?,
//                     incomplete?, sessionId? }
//
// An omitted sink means "no issues in that sink". Message mode compares the
// documented fields only — order-insensitively, `wireIds` as a SET (it is an
// identity list, duplicate occurrences collapse), our internal `level` ignored —
// and requires BOTH the baseline (restricted to IMPLEMENTED codes) and our port
// to match the frozen block, so a drift of the old oracle itself is reported.
// `incomplete` is boolean: absent and `false` normalize the same (the payload
// means "work to do", not an identity). Without an `expected` block the legacy
// deduplicated code-set comparison is unchanged.
//
// The comparator's own contract self-test lives in
// graph-differential-compare.selftest.mjs (run with `pnpm parity:graph
// --self-test`); see PARITY_HARNESS.md §7.1.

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
/** How many issues one failure line shows before "+N more". */
const SHOWN_PER_FAILURE = 3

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
    wireIds:
      Array.isArray(source.wireIds) && source.wireIds.length > 0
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

/** Deduplicated, sorted issue codes. @param {readonly RawIssue[] | undefined} issues */
export const codeSet = (issues) =>
  [...new Set((Array.isArray(issues) ? issues : []).map((issue) => issue?.code))]
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((code) => `${code}`)

/** The baseline issues restricted to the codes the port implements.
 *  @param {readonly RawIssue[] | undefined} issues
 *  @param {ReadonlySet<string>} implemented */
const implementedIssues = (issues, implemented) =>
  (Array.isArray(issues) ? issues : []).filter((issue) => implemented.has(issue?.code))

/** One issue as a compact line: nulls and `incomplete: false` are omitted. */
const describeIssue = (issue) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(issue).filter(([, value]) => {
        if (value === null || value === false) {
          return false
        }

        return !(Array.isArray(value) && value.length === 0)
      }),
    ),
  )

const multiset = (issues) => {
  const counts = new Map()

  for (const issue of normalizeIssues(issues)) {
    const key = JSON.stringify(issue)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return counts
}

/** Issues in `left` whose multiplicity exceeds `right`, in canonical order. */
const surplus = (left, right) => {
  const keys = []

  for (const [key, count] of left) {
    const remaining = count - (right.get(key) ?? 0)

    for (let at = 0; at < remaining; at += 1) {
      keys.push(key)
    }
  }

  return keys.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

const summarise = (keys) =>
  `${keys
    .slice(0, SHOWN_PER_FAILURE)
    .map((key) => describeIssue(JSON.parse(key)))
    .join(
      ", ",
    )}${keys.length > SHOWN_PER_FAILURE ? ` (+${keys.length - SHOWN_PER_FAILURE} more)` : ""}`

/** Concise per-issue diff: what the actual list is missing or has extra. */
const diffIssues = (expected, actual) => {
  const want = multiset(expected)
  const got = multiset(actual)
  const failures = []

  const missing = surplus(want, got)
  const extra = surplus(got, want)

  if (missing.length > 0) {
    failures.push(`missing ${summarise(missing)}`)
  }

  if (extra.length > 0) {
    failures.push(`extra ${summarise(extra)}`)
  }

  return failures
}

const compareSink = (input) => {
  const { sink, expected, baseline, ours, implemented } = input

  if (expected === undefined || expected === null) {
    const want = codeSet(implementedIssues(baseline[sink], implemented))
    const got = codeSet(ours[sink])

    return JSON.stringify(want) === JSON.stringify(got)
      ? { ok: true, failures: [] }
      : {
          ok: false,
          failures: [`codes: baseline ${JSON.stringify(want)} ours ${JSON.stringify(got)}`],
        }
  }

  const frozen = normalizeIssues(expected[sink] ?? [])
  const drift = diffIssues(frozen, implementedIssues(baseline[sink], implemented)).map(
    (failure) => `baseline ${sink}: ${failure}`,
  )
  const mismatch = diffIssues(frozen, ours[sink]).map((failure) => `ours ${sink}: ${failure}`)
  const failures = [...drift, ...mismatch]

  return { ok: failures.length === 0, failures }
}

/**
 * Compare one row's two sinks. A missing (`undefined`) or `null` `expected`
 * keeps the legacy code-set contract; a present block compares codes + exact
 * messages + payloads.
 * @param {{ expected: unknown, baseline: { errors: readonly RawIssue[], warnings: readonly RawIssue[] }, ours: { errors: readonly RawIssue[], warnings: readonly RawIssue[] }, implemented: ReadonlySet<string> }} input
 * @returns {{ mode: "codes" | "messages", ok: boolean, failures: string[] }}
 */
export const compareRow = (input) => {
  const { expected, baseline, ours, implemented } = input
  const errors = compareSink({ sink: "errors", expected, baseline, ours, implemented })
  const warnings = compareSink({ sink: "warnings", expected, baseline, ours, implemented })

  return {
    mode: expected === undefined || expected === null ? "codes" : "messages",
    ok: errors.ok && warnings.ok,
    failures: [...errors.failures, ...warnings.failures],
  }
}
