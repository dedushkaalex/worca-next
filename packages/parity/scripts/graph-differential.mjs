// Differential oracle: baseline validate.mjs vs our Effect-TS port.
// Run from the repository root: node packages/parity/scripts/graph-differential.mjs
import { execSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")

const baseline = await import(pathToFileURL(resolve(legacyRoot, "src/shared/graph/validate.mjs")))

const ours = await import(
  pathToFileURL(resolve(repoRoot, "packages/domain/src/graph/validation.ts"))
)

const IMPLEMENTED = new Set([
  "V1",
  "V2",
  "V3",
  "V4",
  "V5",
  "V6",
  "V7",
  "V8",
  "V9",
  "V10",
  "V11",
  "V12",
  "V13",
])

const md = (id, required = false) => ({ id, type: "md", required })
const out = (id, type, when) => (when === undefined ? { id, type } : { id, type, when })

/** One fixture port set, shared by both validators (see the per-side adapters
 *  below). `meta` is present on every resolved node — the baseline's `metaOf()`
 *  is the whole resolved object, so it is non-null for every ported node too. */
const ports = (inputs, outputs, meta = {}) => ({
  known: true,
  ported: true,
  inputs,
  outputs,
  meta,
})

const PORTS = {
  n_task: ports([], [out("task", "md")]),
  n_end: ports([md("result", true)], []),
  n_agent: ports([md("task", true)], [out("plan", "md")]),
  n_script: ports([], [out("report", "json")]),
}

const task = { id: "n_task", kind: "task", x: 0, y: 0 }
const end = { id: "n_end", kind: "end", x: 200, y: 0 }
const agent = { id: "n_agent", kind: "agent", key: "planner", x: 100, y: 0 }

const wire = (id, from, fromPort, to, toPort) => ({
  id,
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
})

const valid = {
  version: 2,
  nodes: [task, end, agent],
  wires: [
    wire("w1", "n_task", "task", "n_agent", "task"),
    wire("w2", "n_agent", "plan", "n_end", "result"),
  ],
}

// ── Loop fixtures: two agent nodes in one 2-cycle, hung off the valid trunk so
// the baseline's V20/V21 card-count rules stay quiet. ──
const loopAgent = (id) => ({ id, kind: "agent", key: id.slice(2), x: 300, y: 0 })
const loopTemplate = {
  ...valid,
  nodes: [...valid.nodes, loopAgent("n_a"), loopAgent("n_b")],
  wires: [
    ...valid.wires,
    wire("w3", "n_a", "out", "n_b", "in"),
    wire("w4", "n_b", "out", "n_a", "in"),
  ],
}

/** Neither output is `when:'blocking'`, so no wire carries a loop budget: V10. */
const plainCyclePorts = {
  n_a: ports([md("in")], [out("out", "md")]),
  n_b: ports([md("in")], [out("out", "md")]),
}

/**
 * Ports for the 2-cycle fixtures. `startable` decides whether the first agent's
 * required input is fed from outside the cycle (clean loop) or from inside it
 * (every member waits on the other -> V11 deadlock).
 */
const blockingCyclePorts = (startable) => ({
  n_a: ports([md("in", startable)], [out("out", "md", "blocking")], {
    verdict: true,
  }),
  n_b: ports([md("in", true)], [out("out", "md", "blocking")], { verdict: true }),
})

const andNode = { id: "n_and", kind: "and", config: { arity: 99 }, x: 300, y: 0 }
const gateInputs = Array.from({ length: 8 }, (_, index) => ({
  id: `in${index + 1}`,
  type: "any",
  required: true,
}))

const fixtures = [
  ["valid graph", valid],
  ["V1 version", { ...valid, version: 1 }],
  ["V1 empty nodes", { ...valid, nodes: [], wires: [] }],
  ["V1 wires not array", { ...valid, wires: undefined }],
  ["V2 duplicate node id", { ...valid, nodes: [task, { ...task, y: 10 }, end, agent] }],
  ["V2 bad node id", { ...valid, nodes: [{ ...task, id: "task" }, end, agent] }],
  ["V3 unknown kind", { ...valid, nodes: [{ ...task, kind: "loop" }, end, agent] }],
  ["V3 agent missing key", { ...valid, nodes: [task, end, { ...agent, key: undefined }] }],
  ["V3 task with key", { ...valid, nodes: [{ ...task, key: "x" }, end, agent] }],
  [
    "V4 unknown agent key",
    valid,
    { n_agent: { known: false, ported: false, inputs: [], outputs: [] } },
  ],
  [
    "V4 placeable false",
    valid,
    { n_agent: ports([md("task", true)], [out("plan", "md")], { placeable: false }) },
  ],
  [
    "V5 wire unknown node",
    { ...valid, wires: [wire("w1", "n_missing", "task", "n_end", "result")] },
  ],
  [
    "V5 wire undeclared port",
    { ...valid, wires: [wire("w1", "n_task", "nope", "n_end", "result")] },
  ],
  ["V6 duplicate wire id", { ...valid, wires: [valid.wires[0], { ...valid.wires[1], id: "w1" }] }],
  ["V6 duplicate pair", { ...valid, wires: [valid.wires[0], { ...valid.wires[0], id: "w9" }] }],
  [
    "V7 two wires into one input",
    {
      ...valid,
      nodes: [task, end, agent, { ...task, id: "n_task2" }],
      wires: [
        wire("w1", "n_task", "task", "n_agent", "task"),
        wire("w2", "n_task2", "task", "n_agent", "task"),
      ],
    },
  ],
  [
    "V8 type mismatch",
    {
      ...valid,
      nodes: [task, { ...end, kind: "end" }],
      wires: [wire("w1", "n_task", "task", "n_script", "report")],
    },
  ],
  ["V9 unwired required input", { ...valid, wires: [valid.wires[0]] }],
  ["V10 budget-free cycle", loopTemplate, plainCyclePorts],
  ["V11 deadlocked cycle", loopTemplate, blockingCyclePorts(true)],
  ["clean blocking loop", loopTemplate, blockingCyclePorts(false)],
  [
    "V12 gate arity and unwired inputs",
    { ...valid, nodes: [...valid.nodes, andNode] },
    { n_and: ports(gateInputs, [out("out", "void", "always")]) },
  ],
  [
    "V13 verdict-less blocking output and maxCycles on a plain wire",
    { ...valid, wires: [{ ...valid.wires[0], config: { maxCycles: 5 } }, valid.wires[1]] },
    { n_agent: ports([md("task", true)], [out("plan", "md", "blocking")]) },
  ],
]

// Baseline `portsOf()` stores the whole resolved object as its `meta`, so its
// rules read `placeable`/`verdict` at the TOP LEVEL; our PortsResolution keeps
// them under `meta`. One fixture vocabulary, one adapter per side.
const baselineSpec = (spec) => (spec.meta === undefined ? spec : { ...spec, ...spec.meta })
const oursSpec = (spec) => spec

const onlyImplemented = (codes) =>
  codes.filter((code) => IMPLEMENTED.has(code)).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const baselineCodes = (issues) =>
  [...new Set(issues.map((i) => i.code))].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

/** @type {Array<{fixture: string, baseline: string[], expectedImplemented: string[], ours: string[], ok: boolean}>} */
const rows = []
let failed = 0

for (const [name, template, portOverrides = {}] of fixtures) {
  const specs = { ...PORTS, ...portOverrides }
  const baselinePorts = Object.fromEntries(
    Object.entries(specs).map(([id, spec]) => [id, baselineSpec(spec)]),
  )
  const oursPorts = Object.fromEntries(
    Object.entries(specs).map(([id, spec]) => [id, oursSpec(spec)]),
  )
  const baselineResult = baseline.validateGraph(
    structuredClone(template),
    (node) => baselinePorts[node.id],
  )
  const oursResult = ours.validateGraph(structuredClone(template), (id) => oursPorts[id])
  const expected = onlyImplemented(baselineCodes(baselineResult.errors))
  const actual = [...new Set(oursResult.errors.map((i) => i.code))].toSorted((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  const ok = JSON.stringify(expected) === JSON.stringify(actual)

  if (!ok) {
    failed += 1
  }

  rows.push({
    fixture: name,
    baseline: baselineCodes(baselineResult.errors),
    expectedImplemented: expected,
    ours: actual,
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
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match on V1–V13`,
)

for (const row of rows.filter((r) => !r.ok)) {
  console.log(
    `FAIL ${row.fixture}: baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)} (baseline all=${JSON.stringify(row.baseline)})`,
  )
}

console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
