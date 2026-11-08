// Differential oracle: baseline agent-meta.mjs vs our normalizeAgentMeta port.
// Run from the repository root: node packages/parity/scripts/agent-meta-differential.mjs
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")
const baseline = await import(pathToFileURL(resolve(legacyRoot, "src/shared/graph/agent-meta.mjs")))
const ours = await import(
  pathToFileURL(resolve(repoRoot, "packages/domain/src/graph/agent-meta.ts"))
)
const contracts = await import(
  pathToFileURL(resolve(repoRoot, "packages/contracts/src/agent-meta.ts"))
)
const askFixture = await import(
  pathToFileURL(resolve(repoRoot, "packages/domain/src/graph/__tests__/agent-meta-ask-fixture.ts"))
)

const out = (patch = {}) => ({ id: "plan", type: "md", filename: "{base}-plan.md", ...patch })
const meta = (patch = {}) => ({
  metaVersion: 2,
  key: "planner",
  runnerType: "producer",
  inputs: [],
  outputs: [out()],
  ...patch,
})

/** The projected field list must cover every modeled key: a newly modeled meta
 *  field that is not compared here fails fast instead of silently diverging. */
const PROJECTED_META_KEYS = [
  "ask",
  "key",
  "metaVersion",
  "displayName",
  "description",
  "color",
  "domain",
  "order",
  "runnerType",
  "portSummary",
  "verdict",
  "sideEffect",
  "progressStage",
  "placeable",
]

const sortedKeys = (keys) =>
  JSON.stringify([...keys].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)))

const PROJECTED_KEYS = [...PROJECTED_META_KEYS, "inputs", "outputs"]

if (sortedKeys(PROJECTED_KEYS) !== sortedKeys(contracts.AGENT_MODELED_META_KEYS)) {
  throw new Error(
    "project() does not cover every AGENT_MODELED_META_KEYS entry — update the projection",
  )
}

/** The core meta surface both sides materialize (deferred baseline keys are
 *  preserved verbatim by our normalizer, not normalized, so they are not
 *  compared here). */
const project = (value) => ({
  ask: value.ask,
  key: value.key,
  metaVersion: value.metaVersion,
  displayName: value.displayName,
  description: value.description,
  color: value.color,
  domain: value.domain,
  order: value.order,
  runnerType: value.runnerType,
  portSummary: value.portSummary,
  verdict: value.verdict,
  sideEffect: value.sideEffect,
  progressStage: value.progressStage,
  placeable: value.placeable,
  inputs: value.inputs.map((p) => ({
    id: p.id,
    type: p.type,
    label: p.label,
    description: p.description,
    required: p.required,
    loop: p.loop,
    expands: p.expands,
    as: p.as,
  })),
  outputs: value.outputs.map((p) => ({
    id: p.id,
    type: p.type,
    label: p.label,
    description: p.description,
    when: p.when,
    store: p.store,
    filename: p.filename,
  })),
})

const ninePorts = Array.from({ length: 9 }, (_, index) => ({ id: `p${index}`, type: "md" }))

const validForm = askFixture.VALID_FORM
const nineForms = Object.fromEntries(
  Array.from({ length: 9 }, (_, index) => [`f${index}`, validForm]),
)
const nestTo = (depth) => {
  let nested = { x: 1 }

  for (let level = 0; level < depth; level += 1) {
    nested = { nest: nested }
  }

  return nested
}
/** The block wrapper (`{forms:{pick:...}}`) adds three levels above the chain:
 *  nestTo(253) reaches exactly `ASK_BLOCK_LIMITS.maxJsonDepth` (256), one more
 *  level is over the limit. */
const deepAtLimit = nestTo(253)
const deepPastLimit = nestTo(254)

const cases = [
  ["non-object meta", "nope"],
  ["minimal", meta()],
  [
    "defaults",
    meta({ displayName: "", description: 5, color: "pink", domain: "Nope", order: "7" }),
  ],
  [
    "port label/description trimming",
    meta({
      inputs: [{ id: "task", type: "md", label: "  Task  ", description: " the job " }],
      outputs: [out({ label: " Plan ", description: " written " })],
    }),
  ],
  ["bad key", meta({ key: "1bad" })],
  ["unknown key", meta({ futureKey: { nested: true } })],
  ["padded key", meta({ key: "  planner  " })],
  ["missing key", meta({ key: "" })],
  ["bad version", meta({ metaVersion: 1 })],
  ["bad runner", meta({ runnerType: "boss" })],
  ["verifier no verdict", meta({ runnerType: "verifier" })],
  ["verifier verdict", meta({ runnerType: "verifier", verdict: { filename: "v.md" } })],
  ["verifier bad verdict", meta({ runnerType: "verifier", verdict: "v.md" })],
  ["verifier bad basename", meta({ runnerType: "verifier", verdict: { filename: "../v.md" } })],
  ["verdict bad basename", meta({ verdict: { filename: "../v.md" } })],
  ["clarifier no json", meta({ runnerType: "clarifier" })],
  ["clarifier json", meta({ runnerType: "clarifier", outputs: [out({ id: "s", type: "json" })] })],
  ["bad order", meta({ order: "nope" })],
  ["bad sideEffect", meta({ sideEffect: "disk" })],
  ["bad progressStage", meta({ progressStage: "ship" })],
  ["bad verdict", meta({ verdict: "v.md" })],
  ["inputs not array", meta({ inputs: "nope" })],
  ["outputs not array", meta({ outputs: "nope" })],
  ["empty outputs", meta({ outputs: [] })],
  ["nine inputs", meta({ inputs: ninePorts })],
  ["nine outputs", meta({ outputs: ninePorts.map((port) => out(port)) })],
  ["input port not object", meta({ inputs: [null] })],
  ["output port not object", meta({ outputs: [null] })],
  ["bad port id", meta({ inputs: [{ id: "Bad", type: "md" }] })],
  ["any type", meta({ inputs: [{ id: "x", type: "any" }] })],
  ["reserved await input", meta({ inputs: [{ id: "await", type: "md" }] })],
  ["reserved await output", meta({ outputs: [out({ id: "await" })] })],
  [
    "duplicate input ids",
    meta({
      inputs: [
        { id: "x", type: "md" },
        { id: "x", type: "md" },
      ],
    }),
  ],
  ["duplicate output ids", meta({ outputs: [out({ id: "x" }), out({ id: "x" })] })],
  ["void input with filename", meta({ inputs: [{ id: "x", type: "void", filename: "x.md" }] })],
  ["void output with store", meta({ outputs: [{ id: "done", type: "void", store: "run" }] })],
  ["loop coercion", meta({ inputs: [{ id: "back", type: "md", loop: true }] })],
  ["expands non-json", meta({ inputs: [{ id: "x", type: "md", expands: true }] })],
  ["bad as", meta({ inputs: [{ id: "x", type: "md", as: "nope" }] })],
  ["as mismatch", meta({ inputs: [{ id: "x", type: "md", as: "answers" }] })],
  ["worktree on md", meta({ inputs: [{ id: "x", type: "md", as: "worktree" }] })],
  ["file on void", meta({ inputs: [{ id: "x", type: "void", as: "file" }] })],
  ["void input no as", meta({ inputs: [{ id: "x", type: "void" }] })],
  ["bad when", meta({ outputs: [out({ when: "sometimes" })] })],
  ["blocking no verdict", meta({ outputs: [out({ when: "blocking" })] })],
  ["bad store", meta({ outputs: [out({ store: "disk" })] })],
  [
    "void output",
    meta({ outputs: [{ id: "done", type: "void" }], inputs: [{ id: "task", type: "md" }] }),
  ],
  ["placeable false", meta({ placeable: false })],
  ["bad identity", meta({ key: "BAD KEY", metaVersion: 1 })],
  ["ask valid form", meta({ ask: { forms: { pick: validForm } } })],
  ["ask dropped form", meta({ ask: { forms: { bad: 42 } } })],
  ["ask mixed forms", meta({ ask: { forms: { bad: 42, pick: validForm } } })],
  ["ask non-object block", meta({ ask: "nope" })],
  ["ask too many forms", meta({ ask: { forms: nineForms } })],
  ["ask depth at limit", meta({ ask: { forms: { pick: deepAtLimit } } })],
  ["ask depth one past limit", meta({ ask: { forms: { pick: deepPastLimit } } })],
  ["ask byte limit", meta({ ask: { forms: { pick: { title: "Ж".repeat(40000) } } } })],
  ["ask object without forms", meta({ ask: { futureFlag: true } })],
  [
    "ask depth limit with extras",
    meta({ ask: { forms: { pick: deepPastLimit }, futureFlag: true } }),
  ],
  ["ask empty forms block", meta({ ask: { forms: {} } })],
  [
    "ask extras with surviving form (known divergence)",
    meta({ ask: { forms: { pick: validForm }, futureFlag: true } }),
  ],
  [
    "ask layout-invalid form (known divergence)",
    meta({ ask: { forms: { pick: { ...validForm, layout: [{ widget: "nope" }] } } } }),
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
          ...Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`f${index}`, validForm])),
        },
      },
    }),
  ],
  [
    "deferred keys",
    meta({
      fanOut: true,
      workspaceStrategy: "explore",
      mockRole: "writer",
      needsRepo: true,
      asksQuestions: true,
      questionsLocked: false,
      humanEffort: { hours: 1 },
    }),
  ],
]

/** Our unknown-key warning is an extension: the baseline silently ignores
 *  unknown top-level keys, we warn and preserve them. Keyed by case name so
 *  more extension cases can be added without touching the comparison. */
const WARNING_EXTENSION = new Map([
  ["unknown key", ['unknown meta key "futureKey" — preserved and ignored']],
])

/** Intentional, documented divergences from the baseline instead of silently
 *  passing them: the per-form gate is SHAPE-only (the layout walk, schema
 *  dialect and auto-answer checks are later tickets), and unknown ask-block
 *  keys are preserved (T1.6b) where the baseline strips them. Each checker
 *  asserts BOTH sides explicitly, so a change on either side fails the run. */
const KNOWN_DIVERGENCE = new Map([
  [
    "ask layout-invalid form (known divergence)",
    ({ baselineResult, oursResult, baselineWarnings }) => {
      const drop = baselineWarnings.find((warning) => warning.includes("planner/pick: layout#1:"))

      return (
        baselineResult.meta?.ask === undefined &&
        drop !== undefined &&
        String(drop).includes("not in the catalog") &&
        oursResult.meta?.ask?.forms?.pick !== undefined
      )
    },
  ],
  [
    "ask extras with surviving form (known divergence)",
    ({ baselineResult, oursResult }) =>
      JSON.stringify(baselineResult.meta?.ask) === JSON.stringify({ forms: { pick: validForm } }) &&
      JSON.stringify(oursResult.meta?.ask) ===
        JSON.stringify({ futureFlag: true, forms: { pick: validForm } }),
  ],
])

let failures = 0

for (const [name, raw] of cases) {
  const baselineWarnings = []
  const baselineResult = baseline.normalizeAgentMeta(structuredClone(raw), {
    warn: (message) => baselineWarnings.push(message),
  })
  const oursResult = ours.normalizeAgentMeta(structuredClone(raw))
  const errorsOk = JSON.stringify(baselineResult.errors) === JSON.stringify(oursResult.errors)

  const expectedWarnings = WARNING_EXTENSION.get(name)

  const warningsOk =
    expectedWarnings === undefined
      ? JSON.stringify(baselineWarnings) === JSON.stringify(oursResult.warnings)
      : JSON.stringify(baselineWarnings) === "[]" &&
        JSON.stringify(oursResult.warnings) === JSON.stringify(expectedWarnings)
  const metaOk =
    baselineResult.meta === null || oursResult.meta === null
      ? baselineResult.meta === oursResult.meta
      : JSON.stringify(project(baselineResult.meta)) === JSON.stringify(project(oursResult.meta))
  const divergence = KNOWN_DIVERGENCE.get(name)
  const knownOk =
    divergence === undefined
      ? undefined
      : divergence({ baselineResult, oursResult, baselineWarnings })
  // The error lists are always compared; a registered divergence only replaces
  // the meta/warning comparison, never the error gate.
  const ok =
    divergence === undefined ? errorsOk && metaOk && warningsOk : errorsOk && knownOk === true

  if (ok) {
    console.log(divergence === undefined ? "PASS" : "PASS (known divergence)", name)
    continue
  }

  failures += 1
  console.log("FAIL", name)

  if (!errorsOk) {
    console.log("  errors baseline:", JSON.stringify(baselineResult.errors))
    console.log("  errors ours:    ", JSON.stringify(oursResult.errors))
  }

  if (!warningsOk) {
    console.log("  warnings baseline:", JSON.stringify(baselineWarnings))
    console.log("  warnings ours:    ", JSON.stringify(oursResult.warnings))
  }

  if (!metaOk) {
    const baselineMeta = baselineResult.meta === null ? null : project(baselineResult.meta)
    const oursMeta = oursResult.meta === null ? null : project(oursResult.meta)

    console.log("  meta baseline:", JSON.stringify(baselineMeta))
    console.log("  meta ours:    ", JSON.stringify(oursMeta))
  }
}

console.log(
  failures === 0
    ? `agent-meta differential: ${cases.length}/${cases.length} fixtures match the baseline`
    : `agent-meta differential: ${failures} mismatch(es)`,
)
process.exit(failures === 0 ? 0 : 1)
