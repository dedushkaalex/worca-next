// Differential oracle: baseline validate.mjs vs our Effect-TS port.
// Run from the repository root: node packages/parity/scripts/graph-differential.mjs
// Base fixtures live in graph-differential-fixtures.mjs, session fixtures
// (V25–V30) in graph-differential-session-fixtures.mjs, the V31 provider rows
// in graph-differential-role-review-fixtures.mjs, the V3/V8 type parity rows in
// graph-differential-type-fixtures.mjs and the V4 script rows in
// graph-differential-script-fixtures.mjs.
import { execSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import {
  BASE_PORTS,
  IMPLEMENTED,
  fixtures as baseFixtures,
} from "./graph-differential-fixtures.mjs"
import { roleReviewProviderFixtures } from "./graph-differential-role-review-fixtures.mjs"
import { scriptFixtures } from "./graph-differential-script-fixtures.mjs"
import { sessionFixtures } from "./graph-differential-session-fixtures.mjs"
import { typeFixtures } from "./graph-differential-type-fixtures.mjs"

const fixtures = [
  ...baseFixtures,
  ...sessionFixtures,
  ...roleReviewProviderFixtures,
  ...typeFixtures,
  ...scriptFixtures,
]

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

const codeSet = (issues) =>
  [...new Set(issues.map((i) => i.code))].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const onlyImplemented = (codes) => codes.filter((code) => IMPLEMENTED.has(code))
const sameCodes = (left, right) => JSON.stringify(left) === JSON.stringify(right)

/** V14–V24/V31 mix errors and warnings, so the two sinks are compared
 *  separately — a code landing in the wrong sink is a divergence, not noise. */
const rows = []
let failed = 0

for (const [name, template, portOverrides = {}] of fixtures) {
  const specs = { ...BASE_PORTS, ...portOverrides }
  const baselinePorts = baselinePortsFor(portOverrides)
  const baselineResult = baseline.validateGraph(
    structuredClone(template),
    (n) => baselinePorts[n.id],
  )
  const oursResult = ours.validateGraph(structuredClone(template), (id) => specs[id])
  const expectedErrors = onlyImplemented(codeSet(baselineResult.errors))
  const expectedWarnings = onlyImplemented(codeSet(baselineResult.warnings))
  const oursErrors = codeSet(oursResult.errors)
  const oursWarnings = codeSet(oursResult.warnings)
  const ok = sameCodes(expectedErrors, oursErrors) && sameCodes(expectedWarnings, oursWarnings)
  failed += ok ? 0 : 1
  rows.push({
    fixture: name,
    baseline: codeSet(baselineResult.errors),
    expectedImplemented: expectedErrors,
    ours: oursErrors,
    baselineWarnings: codeSet(baselineResult.warnings),
    expectedWarnings,
    oursWarnings,
    ok,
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
  summary: { fixtures: fixtures.length, failed, passed: fixtures.length - failed },
  rows,
}

const outPath = resolve(repoRoot, "docs/modernization/graph-differential.json")
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)

console.log(
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match on the implemented code set`,
)
for (const row of rows.filter((r) => !r.ok)) {
  console.log(
    `FAIL ${row.fixture}: errors baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)}; warnings baseline=${JSON.stringify(row.expectedWarnings)} ours=${JSON.stringify(row.oursWarnings)} (baseline all errors=${JSON.stringify(row.baseline)} warnings=${JSON.stringify(row.baselineWarnings)})`,
  )
}
console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
