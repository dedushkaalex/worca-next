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
  "V14",
  "V15",
  "V16",
  "V17",
  "V18",
])

const md = (id, required = false) => ({ id, type: "md", required })
/** An input port with any extra declaration flags (`expands`, `loop`, `synthetic`). */
const port = (id, type, extra = {}) => ({ id, type, ...extra })
const out = (id, type, when) => (when === undefined ? { id, type } : { id, type, when })

/** One fixture port set shared by both validators. Every resolved node carries
 *  `meta`; the baseline adapter below flattens it because its `metaOf()` IS the
 *  resolved object, so its rules read placeable/verdict at the top level. */
const ports = (inputs, outputs, meta = {}) => ({ known: true, ported: true, inputs, outputs, meta })
const agentPorts = (inputs, outputs, meta) => ({ n_agent: ports(inputs, outputs, meta) })
const PLAN = [out("plan", "md")]
const BLOCKING_OUT = [out("out", "md", "blocking")]

const PORTS = {
  n_task: ports([], [out("task", "md")]),
  n_end: ports([md("result", true)], []),
  n_agent: ports([md("task", true)], PLAN),
  n_script: ports([], [out("report", "json")]),
}

const task = { id: "n_task", kind: "task", x: 0, y: 0 }
const end = { id: "n_end", kind: "end", x: 200, y: 0 }
const agent = { id: "n_agent", kind: "agent", key: "planner", x: 100, y: 0 }
const scriptNode = { id: "n_script", kind: "script", key: "report", x: 300, y: 0 }
const isoNode = { id: "n_iso", kind: "agent", key: "iso", x: 300, y: 0 }
const srcNode = { id: "n_src", kind: "agent", key: "src", x: 300, y: 0 }
const peer = (id) => ({ id, kind: "agent", key: id.slice(2), x: 300, y: 0 })

/** Wire from node `f` port `fp` to node `t` port `tp`. */
const wire = (id, f, fp, t, tp) => ({ id, from: { node: f, port: fp }, to: { node: t, port: tp } })

const valid = {
  version: 2,
  nodes: [task, end, agent],
  wires: [
    wire("w1", "n_task", "task", "n_agent", "task"),
    wire("w2", "n_agent", "plan", "n_end", "result"),
  ],
}

// Loop fixtures: a 2-cycle hung off the trunk; the w5 seed keeps it reachable
// from the task entry, so V15 stays quiet.
const loopTemplate = {
  ...valid,
  nodes: [...valid.nodes, peer("n_a"), peer("n_b")],
  wires: [
    ...valid.wires,
    wire("w3", "n_a", "out", "n_b", "in"),
    wire("w4", "n_b", "out", "n_a", "in"),
    wire("w5", "n_task", "task", "n_a", "seed"),
  ],
}

/** No `when:'blocking'` output, so no wire carries a loop budget: V10. */
const plainCyclePorts = {
  n_a: ports([md("in"), md("seed")], [out("out", "md")]),
  n_b: ports([md("in")], [out("out", "md")]),
}

/** `startable` feeds n_a's required input from outside the cycle (clean) or leaves
 *  it on the cycle's inner wire (every member waits on the other -> V11 deadlock). */
const blockingCyclePorts = (startable) => ({
  n_a: ports([md("in", startable), md("seed")], BLOCKING_OUT, { verdict: true }),
  n_b: ports([md("in", true)], BLOCKING_OUT, { verdict: true }),
})

const andNode = { id: "n_and", kind: "and", config: { arity: 99 }, x: 300, y: 0 }
const gateInputs = Array.from({ length: 8 }, (_, i) =>
  port(`in${i + 1}`, "any", { required: true }),
)
const isoPorts = { n_iso: ports([md("in")], [out("out", "md")]) }
const expands = (type) => port("task", type, { required: true, expands: true })

/** @type {Array<[string, Record<string, unknown>, Record<string, unknown>?]>} */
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
  ["V4 placeable false", valid, agentPorts([md("task", true)], PLAN, { placeable: false })],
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
    { ...valid, nodes: [task, end], wires: [wire("w1", "n_task", "task", "n_script", "report")] },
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
    agentPorts([md("task", true)], [out("plan", "md", "blocking")]),
  ],
  ["V14 expands on a non-json input", valid, agentPorts([expands("md")], PLAN)],
  [
    "clean expands on a json input",
    {
      ...valid,
      nodes: [...valid.nodes, scriptNode],
      wires: [
        wire("w1", "n_task", "task", "n_script", "in"),
        wire("w2", "n_script", "report", "n_agent", "task"),
        wire("w3", "n_agent", "plan", "n_end", "result"),
      ],
    },
    {
      ...agentPorts([expands("json")], PLAN),
      n_script: ports([md("in")], [out("report", "json")]),
    },
  ],
  ["V15 unreachable node", { ...valid, nodes: [...valid.nodes, isoNode] }, isoPorts],
  [
    "clean reachable node",
    {
      ...valid,
      nodes: [...valid.nodes, isoNode],
      wires: [...valid.wires, wire("w3", "n_agent", "plan", "n_iso", "in")],
    },
    isoPorts,
  ],
  [
    "V16 awaitAll no-op with one wired input",
    { ...valid, nodes: [task, { ...agent, config: { awaitAll: true } }, end] },
  ],
  [
    "clean awaitAll with two wired inputs",
    {
      ...valid,
      nodes: [task, { ...agent, config: { awaitAll: true } }, end, scriptNode],
      wires: [
        valid.wires[0],
        wire("w2", "n_script", "report", "n_agent", "ctx"),
        wire("w3", "n_agent", "plan", "n_end", "result"),
      ],
    },
    {
      n_agent: ports([md("task", true), md("ctx")], PLAN),
      n_script: ports([], [out("report", "md")]),
    },
  ],
  [
    "V17 unknown config keys",
    {
      ...valid,
      nodes: [task, { ...agent, config: { bogusTunable: true } }, end],
      wires: [{ ...valid.wires[0], config: { bogusWireKey: true } }, valid.wires[1]],
    },
  ],
  [
    "clean known config keys",
    {
      ...valid,
      nodes: [
        { ...task, config: { planStoreSeed: true } },
        { ...agent, config: { model: "cheap" } },
        end,
      ],
    },
  ],
  [
    "V18 double-fire from always-sourced inputs",
    {
      ...valid,
      nodes: [...valid.nodes, srcNode],
      wires: [
        wire("w1", "n_task", "task", "n_src", "in"),
        wire("w2", "n_src", "out1", "n_agent", "in1"),
        wire("w3", "n_src", "out2", "n_agent", "in2"),
        wire("w4", "n_agent", "plan", "n_end", "result"),
      ],
    },
    {
      n_agent: ports([md("in1"), md("in2")], PLAN),
      n_src: ports([md("in")], [out("out1", "md"), out("out2", "md")]),
    },
  ],
  [
    "clean task-sourced input",
    {
      ...valid,
      nodes: [...valid.nodes, srcNode],
      wires: [
        wire("w1", "n_task", "task", "n_src", "in"),
        wire("w2", "n_src", "out1", "n_agent", "in2"),
        wire("w3", "n_task", "task", "n_agent", "in1"),
        wire("w4", "n_agent", "plan", "n_end", "result"),
      ],
    },
    { n_agent: ports([md("in1"), md("in2")], PLAN), n_src: ports([md("in")], [out("out1", "md")]) },
  ],
]

// The baseline's `metaOf()` IS the resolved object, so it reads
// placeable/verdict at the TOP level; our PortsResolution keeps them in `meta`.
const baselineSpec = (spec) => (spec.meta === undefined ? spec : { ...spec, ...spec.meta })
const baselinePortsFor = (overrides) =>
  Object.fromEntries(
    Object.entries({ ...PORTS, ...overrides }).map(([id, s]) => [id, baselineSpec(s)]),
  )

const codeSet = (issues) =>
  [...new Set(issues.map((i) => i.code))].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const onlyImplemented = (codes) => codes.filter((code) => IMPLEMENTED.has(code))
const sameCodes = (left, right) => JSON.stringify(left) === JSON.stringify(right)

/**
 * V14 is an error; V15–V18 are warnings, so the two sinks are compared
 * separately — a code landing in the wrong sink is a divergence, not noise.
 */
const rows = []
let failed = 0

for (const [name, template, portOverrides = {}] of fixtures) {
  const specs = { ...PORTS, ...portOverrides }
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
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match on V1–V18`,
)
for (const row of rows.filter((r) => !r.ok)) {
  console.log(
    `FAIL ${row.fixture}: errors baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)}; warnings baseline=${JSON.stringify(row.expectedWarnings)} ours=${JSON.stringify(row.oursWarnings)} (baseline all errors=${JSON.stringify(row.baseline)} warnings=${JSON.stringify(row.baselineWarnings)})`,
  )
}
console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
