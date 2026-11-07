// Differential oracle: baseline validate.mjs vs our Effect-TS port.
// Run from the repository root: node packages/parity/scripts/graph-differential.mjs
import { execSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")
const load = (root, rel) => import(pathToFileURL(resolve(root, rel)))
const baseline = await load(legacyRoot, "src/shared/graph/validate.mjs")
const ours = await load(repoRoot, "packages/domain/src/graph/validation.ts")

// V22 (script config) is not ported in T1.4a; V25–V30 are session rules (T1.4b/c).
const IMPLEMENTED = new Set(
  Array.from({ length: 24 }, (_, i) => `V${i + 1}`)
    .filter((c) => c !== "V22")
    .concat("V31"),
)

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
const BLOCKING_VERDICT = { verdict: true }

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

// ── Template helpers: every fixture hangs off the valid trunk so the terminal
// rules (V20/V21) stay quiet unless a fixture targets them. ──
const g = (n = [], w = valid.wires) => ({ ...valid, nodes: [...valid.nodes, ...n], wires: w })
const plus = (n, w) => g(n, [...valid.wires, ...w])
const withAgent = (config) => ({ ...valid, nodes: [task, { ...agent, config }, end] })
const trunkWires = (config) => [{ ...valid.wires[0], config }, valid.wires[1]]
const loopIn = (required) => ({ ...md("in", required), loop: true })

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
  n_a: ports([md("in", startable), md("seed")], BLOCKING_OUT, BLOCKING_VERDICT),
  n_b: ports([md("in", true)], BLOCKING_OUT, BLOCKING_VERDICT),
})

const andNode = { id: "n_and", kind: "and", config: { arity: 99 }, x: 300, y: 0 }
const gateInputs = Array.from({ length: 8 }, (_, i) =>
  port(`in${i + 1}`, "any", { required: true }),
)
const isoPorts = { n_iso: ports([md("in")], [out("out", "md")]) }
const expands = (type) => port("task", type, { required: true, expands: true })

// ── T1.4a fixtures: V19–V24 + V31. Bad/clean partner templates. ──
const CTX_AGENT = agentPorts([md("task", true), md("ctx")], PLAN)
const SRC_BLOCKING = { n_src: ports([], BLOCKING_OUT, BLOCKING_VERDICT) }
const ODD_TASK = { n_task: ports([md("x")], [out("task", "md")]) }
const ZERO_AGENT = { n_agent: ports([], PLAN) }
const GOOD_CONFIG = {
  approve: { kind: "plan", port: "plan" },
  maxQuestions: 3,
  promptHints: "hint",
  timeLimitMinutes: 5,
  idleLimitMinutes: 10,
  verdictOptional: true,
  roleReview: { target: "plan", sink: "refiner", roles: [{ key: "alpha", label: "Alpha" }] },
}
const BAD_CONFIG = {
  approve: "nope",
  maxQuestions: 0,
  promptHints: 5,
  timeLimitMinutes: 0,
  idleLimitMinutes: 2000,
  verdictOptional: "yes",
}
const BAD_ROLE_REVIEW = { roleReview: { target: "x", sink: "x", roles: 1 } }
const tplV19 = plus([srcNode], [wire("w3", "n_src", "out", "n_agent", "ctx")])
const tplV19Clean = g([srcNode], [valid.wires[0], wire("w2", "n_src", "out", "n_end", "result")])
const tplV20 = g(
  [{ ...task, id: "n_task2" }],
  [valid.wires[1], wire("w3", "n_agent", "plan", "n_task", "x")],
)
const tplV21 = g([{ ...end, id: "n_end2" }], [valid.wires[0]])
const tplV23 = withAgent(BAD_CONFIG)
const tplV23Clean = withAgent(GOOD_CONFIG)
const tplV24 = { ...valid, wires: trunkWires({ onExhausted: "sometimes" }) }
const tplV31 = withAgent(BAD_ROLE_REVIEW)
const tplV22 = g([{ ...scriptNode, config: { params: "bad" } }])

/** The clean counterpart for V14–V21 + V23/V24/V31 in one connected graph:
 *  json expands input (V14), connected graph (V15), awaitAll with two wired
 *  inputs (V16), known config keys (V17), task-sourced input (V18), blocking
 *  output into the End exempt terminal (V19), valid terminals (V20/V21), good
 *  agent config (V23), onExhausted on a self-loop wire (V24), valid roleReview (V31). */
const cleanTemplate = {
  ...valid,
  nodes: [
    task,
    { ...agent, config: GOOD_CONFIG },
    end,
    { ...peer("n_agent2"), config: { awaitAll: true } },
    srcNode,
    scriptNode,
  ],
  wires: [
    wire("w1", "n_task", "task", "n_agent", "task"),
    wire("w2", "n_src", "out", "n_end", "result"),
    { ...wire("w3", "n_src", "out", "n_src", "in"), config: { onExhausted: "gate" } },
    wire("w4", "n_task", "task", "n_src", "seed"),
    wire("w5", "n_script", "report", "n_agent2", "docs"),
    wire("w6", "n_task", "task", "n_agent2", "task"),
  ],
}
const cleanPorts = {
  n_agent: ports([md("task", true)], PLAN),
  n_agent2: ports(
    [md("task", true), port("docs", "json", { required: true, expands: true })],
    PLAN,
  ),
  n_src: ports([loopIn(false), md("seed")], BLOCKING_OUT, BLOCKING_VERDICT),
  n_script: ports([], [out("report", "json")]),
}

/** A fixture row: [name, template, port overrides]. */
const fx = (name, template, portOverrides) => [name, template, portOverrides]

/** @type {Array<[string, Record<string, unknown>, Record<string, unknown>?]>} */
const fixtures = [
  fx("valid graph", valid),
  fx("V1 version", { ...valid, version: 1 }),
  fx("V1 empty nodes", { ...valid, nodes: [], wires: [] }),
  fx("V1 wires not array", { ...valid, wires: undefined }),
  fx("V2 duplicate node id", { ...valid, nodes: [task, { ...task, y: 10 }, end, agent] }),
  fx("V2 bad node id", { ...valid, nodes: [{ ...task, id: "task" }, end, agent] }),
  fx("V3 unknown kind", { ...valid, nodes: [{ ...task, kind: "loop" }, end, agent] }),
  fx("V3 agent missing key", { ...valid, nodes: [task, end, { ...agent, key: undefined }] }),
  fx("V3 task with key", { ...valid, nodes: [{ ...task, key: "x" }, end, agent] }),
  fx("V4 unknown agent key", valid, {
    n_agent: { known: false, ported: false, inputs: [], outputs: [] },
  }),
  fx("V4 placeable false", valid, agentPorts([md("task", true)], PLAN, { placeable: false })),
  fx("V5 wire unknown node", {
    ...valid,
    wires: [wire("w1", "n_missing", "task", "n_end", "result")],
  }),
  fx("V5 wire undeclared port", {
    ...valid,
    wires: [wire("w1", "n_task", "nope", "n_end", "result")],
  }),
  fx("V6 duplicate wire id", {
    ...valid,
    wires: [valid.wires[0], { ...valid.wires[1], id: "w1" }],
  }),
  fx("V6 duplicate pair", { ...valid, wires: [valid.wires[0], { ...valid.wires[0], id: "w9" }] }),
  fx(
    "V7 two wires into one input",
    g(
      [{ ...task, id: "n_task2" }],
      [
        wire("w1", "n_task", "task", "n_agent", "task"),
        wire("w2", "n_task2", "task", "n_agent", "task"),
      ],
    ),
  ),
  fx("V8 type mismatch", { ...valid, wires: [wire("w1", "n_task", "task", "n_script", "report")] }),
  fx("V9 unwired required input", { ...valid, wires: [valid.wires[0]] }),
  fx("V10 budget-free cycle", loopTemplate, plainCyclePorts),
  fx("V11 deadlocked cycle", loopTemplate, blockingCyclePorts(true)),
  fx("clean blocking loop", loopTemplate, blockingCyclePorts(false)),
  fx("V12 gate arity and unwired inputs", g([andNode]), {
    n_and: ports(gateInputs, [out("out", "void", "always")]),
  }),
  fx(
    "V13 verdict-less blocking output and maxCycles on a plain wire",
    { ...valid, wires: trunkWires({ maxCycles: 5 }) },
    agentPorts([md("task", true)], [out("plan", "md", "blocking")]),
  ),
  fx("V14 expands on a non-json input", valid, agentPorts([expands("md")], PLAN)),
  fx("V15 unreachable node", g([isoNode]), isoPorts),
  fx("V16 awaitAll no-op with one wired input", withAgent({ awaitAll: true })),
  fx("V17 unknown config keys", {
    ...valid,
    nodes: [task, { ...agent, config: { bogusTunable: true } }, end],
    wires: trunkWires({ bogusWireKey: true }),
  }),
  fx(
    "V18 double-fire from always-sourced inputs",
    g(
      [srcNode],
      [
        wire("w1", "n_task", "task", "n_src", "in"),
        wire("w2", "n_src", "out1", "n_agent", "in1"),
        wire("w3", "n_src", "out2", "n_agent", "in2"),
        wire("w4", "n_agent", "plan", "n_end", "result"),
      ],
    ),
    {
      n_agent: ports([md("in1"), md("in2")], PLAN),
      n_src: ports([md("in")], [out("out1", "md"), out("out2", "md")]),
    },
  ),
  fx("V19 blocking output into a keyed input", tplV19, { ...CTX_AGENT, ...SRC_BLOCKING }),
  fx("V20 task count/input/unwired output", tplV20, {
    ...ODD_TASK,
    ...ZERO_AGENT,
    n_task2: ports([], [out("task", "md")]),
  }),
  fx("V21 end count/output/result", tplV21, {
    n_end: ports([], [out("x", "md")]),
    n_end2: ports([], []),
  }),
  fx("V23 bad agent config", tplV23),
  fx("V24 bad onExhausted on a plain wire", tplV24),
  fx("V31 invalid roleReview", tplV31),
  fx("V22 script config is not ported (filtered)", tplV22),
  fx("clean V14–V24 and V31", cleanTemplate, cleanPorts),
  fx("clean V19 blocking into the End terminal", tplV19Clean, {
    n_agent: PORTS.n_agent,
    ...SRC_BLOCKING,
  }),
  fx("clean V23/V31 agent config", tplV23Clean),
  fx("clean V18 task-sourced input without awaitAll", {
    ...valid,
    wires: [wire("w1", "n_task", "task", "n_agent", "task")],
  }),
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

/** V14–V24/V31 mix errors and warnings, so the two sinks are compared
 *  separately — a code landing in the wrong sink is a divergence, not noise. */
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
  `graph differential: ${report.summary.passed}/${report.summary.fixtures} fixtures match on V1–V24/V31`,
)
for (const row of rows.filter((r) => !r.ok)) {
  console.log(
    `FAIL ${row.fixture}: errors baseline=${JSON.stringify(row.expectedImplemented)} ours=${JSON.stringify(row.ours)}; warnings baseline=${JSON.stringify(row.expectedWarnings)} ours=${JSON.stringify(row.oursWarnings)} (baseline all errors=${JSON.stringify(row.baseline)} warnings=${JSON.stringify(row.baselineWarnings)})`,
  )
}
console.log(`report: ${outPath}`)
process.exit(failed === 0 ? 0 : 1)
