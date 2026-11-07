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

const IMPLEMENTED = new Set(["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9"])

const md = (id, required = false) => ({ id, type: "md", required })
const taskPorts = { known: true, ported: true, inputs: [], outputs: [{ id: "task", type: "md" }] }
const endPorts = { known: true, ported: true, inputs: [md("result", true)], outputs: [] }

const plannerPorts = {
  known: true,
  ported: true,
  inputs: [md("task", true)],
  outputs: [{ id: "plan", type: "md" }],
}

const scriptPorts = {
  known: true,
  ported: true,
  inputs: [],
  outputs: [{ id: "report", type: "json" }],
}

const PORTS = {
  n_task: taskPorts,
  n_end: endPorts,
  n_agent: plannerPorts,
  n_script: scriptPorts,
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
  ["V4 unknown agent key", { ...valid, nodes: [task, end, { ...agent, key: "nobody" }] }],
  ["V4 placeable false", { ...valid, nodes: [task, end, agent] }],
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
]

const portsFor = (overrides = {}) => ({ ...PORTS, ...overrides })
const unknownAgent = { known: false, ported: false, inputs: [], outputs: [] }
const unplaceableAgent = { ...plannerPorts, meta: { placeable: false } }
// Baseline portsOf() stores the whole resolved object as `meta`, so it reads a top-level `placeable`.
const unplaceableBaseline = { ...plannerPorts, placeable: false }

const onlyImplemented = (codes) =>
  codes.filter((code) => IMPLEMENTED.has(code)).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const baselineCodes = (issues) =>
  [...new Set(issues.map((i) => i.code))].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

/** @type {Array<{fixture: string, baseline: string[], expectedImplemented: string[], ours: string[], ok: boolean}>} */
const rows = []
let failed = 0

for (const [name, template] of fixtures) {
  const overrides =
    name === "V4 unknown agent key"
      ? { n_agent: unknownAgent }
      : name === "V4 placeable false"
        ? { n_agent: unplaceableAgent }
        : {}

  const placeable = name === "V4 placeable false"
  const baselinePorts = portsFor(placeable ? { n_agent: unplaceableBaseline } : overrides)
  const oursPorts = portsFor(placeable ? { n_agent: unplaceableAgent } : overrides)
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
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match on V1–V9`,
)

for (const row of rows.filter((r) => !r.ok)) {
  console.log(
    `FAIL ${row.fixture}: baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)} (baseline all=${JSON.stringify(row.baseline)})`,
  )
}

console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
