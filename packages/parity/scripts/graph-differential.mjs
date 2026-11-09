// Differential oracle: baseline validate.mjs vs our Effect-TS port.
// Run from the repository root: node packages/parity/scripts/graph-differential.mjs
// Base fixtures live in graph-differential-fixtures.mjs, session fixtures
// (V25–V30) in graph-differential-session-fixtures.mjs, the V31 provider rows
// in graph-differential-role-review-fixtures.mjs, the V3/V8 type parity rows in
// graph-differential-type-fixtures.mjs, the V4 script rows in
// graph-differential-script-fixtures.mjs and the V22 script-config rows in
// graph-differential-v22-fixtures.mjs.
//
// A row is [name, template, portOverrides?, expected?]. Without `expected` the
// runner keeps the legacy deduplicated code-set comparison; with it, the row
// freezes exact issues per sink (code+message+payloads) — see
// graph-differential-compare.mjs and PARITY_HARNESS.md §7.1.
import { execSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import {
  BASE_PORTS,
  IMPLEMENTED,
  fixtures as baseFixtures,
} from "./graph-differential-fixtures.mjs"
import { codeSet, compareRow } from "./graph-differential-compare.mjs"
import { runSelfTest } from "./graph-differential-compare.selftest.mjs"
import { roleReviewProviderFixtures } from "./graph-differential-role-review-fixtures.mjs"
import { scriptFixtures } from "./graph-differential-script-fixtures.mjs"
import { sessionFixtures } from "./graph-differential-session-fixtures.mjs"
import { typeFixtures } from "./graph-differential-type-fixtures.mjs"
import { v22Fixtures } from "./graph-differential-v22-fixtures.mjs"

const fixtures = [
  ...baseFixtures,
  ...sessionFixtures,
  ...roleReviewProviderFixtures,
  ...typeFixtures,
  ...scriptFixtures,
  ...v22Fixtures,
]

/** @type {string[]} */
const argv = process.argv
const selfTestMode = argv.includes("--self-test")

if (selfTestMode) {
  const selfTest = runSelfTest()

  for (const failure of selfTest.failures) {
    console.log(`FAIL comparator self-test: ${failure.name} — ${failure.failures.join("; ")}`)
  }

  console.log(`graph comparator self-test: ${selfTest.passed}/${selfTest.total} cases pass`)
  process.exit(selfTest.failures.length === 0 ? 0 : 1)
}

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")
const load = (root, rel) => import(pathToFileURL(resolve(root, rel)))
const baseline = await load(legacyRoot, "src/shared/graph/validate.mjs")
const ours = await load(repoRoot, "packages/domain/src/graph/validation.ts")

// The baseline's `metaOf()` IS the resolved object, so it reads
// placeable/verdict at the TOP level; our PortsResolution keeps them in `meta`.
const baselineSpec = (spec) => (spec.meta === undefined ? spec : { ...spec, ...spec.meta })
const baselinePortsFor = (overrides) =>
  Object.fromEntries(
    Object.entries({ ...BASE_PORTS, ...overrides }).map(([id, s]) => [id, baselineSpec(s)]),
  )

const onlyImplemented = (codes) => codes.filter((code) => IMPLEMENTED.has(code))

/** V14–V24/V31 mix errors and warnings, so the two sinks are compared
 *  separately — a code landing in the wrong sink is a divergence, not noise. */
const rows = []
let failed = 0
let messageRows = 0

for (const [name, template, portOverrides = {}, expected] of fixtures) {
  const specs = { ...BASE_PORTS, ...portOverrides }
  const baselinePorts = baselinePortsFor(portOverrides)
  const baselineResult = baseline.validateGraph(
    structuredClone(template),
    (n) => baselinePorts[n.id],
  )
  const oursResult = ours.validateGraph(structuredClone(template), (id) => specs[id])
  const result = compareRow({
    expected,
    baseline: { errors: baselineResult.errors, warnings: baselineResult.warnings },
    ours: { errors: oursResult.errors, warnings: oursResult.warnings },
    implemented: IMPLEMENTED,
  })

  if (result.mode === "messages") {
    messageRows += 1
  }

  if (!result.ok) {
    failed += 1
  }

  rows.push({
    fixture: name,
    mode: result.mode,
    baseline: codeSet(baselineResult.errors),
    expectedImplemented: onlyImplemented(codeSet(baselineResult.errors)),
    ours: codeSet(oursResult.errors),
    baselineWarnings: codeSet(baselineResult.warnings),
    expectedWarnings: onlyImplemented(codeSet(baselineResult.warnings)),
    oursWarnings: codeSet(oursResult.warnings),
    ...(result.mode === "messages"
      ? { expected: { errors: expected.errors ?? [], warnings: expected.warnings ?? [] } }
      : {}),
    failures: result.failures,
    ok: result.ok,
  })
}

const legacyHead = execSync(`git -C ${JSON.stringify(legacyRoot)} rev-parse --short HEAD`)
  .toString()
  .trim()
const report = {
  generatedAt: new Date().toISOString(),
  baseline: { repo: "worca-cc", head: legacyHead, validator: "src/shared/graph/validate.mjs" },
  ours: {
    package: "@worca-next/domain",
    validator: "packages/domain/src/graph/validation.ts",
    implemented: [...IMPLEMENTED],
  },
  summary: {
    fixtures: fixtures.length,
    messageRows,
    failed,
    passed: fixtures.length - failed,
  },
  rows,
}

const outPath = resolve(repoRoot, "docs/modernization/graph-differential.json")
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)

console.log(
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match ` +
    `(${messageRows} rows message-checked, ${fixtures.length - messageRows} rows code-set)`,
)
for (const row of rows.filter((r) => !r.ok)) {
  if (row.mode === "messages") {
    console.log(`FAIL ${row.fixture}: ${row.failures.join("; ")}`)
  } else {
    console.log(
      `FAIL ${row.fixture}: errors baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)}; ` +
        `warnings baseline=${JSON.stringify(row.expectedWarnings)} ours=${JSON.stringify(row.oursWarnings)} ` +
        `(baseline all errors=${JSON.stringify(row.baseline)} warnings=${JSON.stringify(row.baselineWarnings)})`,
    )
  }
}
console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
