// Script sidecar differential (T1.7): baseline `script-meta.mjs` vs our port.
// Run from the repository root: node packages/parity/scripts/script-meta-differential.mjs
// The baseline lives in the sibling worca-cc checkout (`../`), like the graph
// differential. Compares, for every corpus sidecar:
//   - the errors array, in order and verbatim;
//   - the warnings array (baseline `warn` sink vs ours);
//   - the normalized meta projection (best-effort meta compared structurally on every case).
import { pathToFileURL } from "node:url"
import { resolve } from "node:path"

const here = import.meta.dirname
const repoRoot = resolve(here, "../../..")
const legacyRoot = resolve(repoRoot, "..")
const load = (root, rel) => import(pathToFileURL(resolve(root, rel)).href)

const baseline = await load(legacyRoot, "src/shared/graph/script-meta.mjs")
const ours = await load(repoRoot, "packages/domain/src/graph/script-meta.ts")

const base = (overrides = {}) => ({
  metaVersion: 2,
  key: "report",
  runtime: "node",
  file: "run.mjs",
  inputs: [],
  outputs: [],
  ...overrides,
})

/** @type {Array<[string, unknown]>} */
const corpus = [
  ["valid node script", base()],
  [
    "full node script",
    base({
      displayName: "Report",
      description: "writes a report",
      color: "teal",
      icon: "doc",
      domain: "docs",
      order: 3,
      timeoutMs: 5000,
      createdBy: "ui",
      updatedBy: "cli",
      verdict: { filename: "verdict.json" },
      outputs: [{ id: "report", type: "md", filename: "report.md" }],
    }),
  ],
  ["per-platform file", base({ file: { default: "run.mjs", win32: "run.cmd" } })],
  [
    "shell command script",
    base({
      runtime: "shell",
      file: undefined,
      command: "echo hi",
      exitCodes: { clean: [0], blocking: [1] },
    }),
  ],
  [
    "shell command-param script",
    base({
      runtime: "shell",
      file: undefined,
      params: [{ id: "cmd", type: "command", required: true }],
    }),
  ],
  [
    "ports config sidecar",
    base({
      ports: "config",
      inputs: undefined,
      outputs: undefined,
      defaultPorts: { inputs: [], outputs: [] },
    }),
  ],
  [
    "params with enum/code/default",
    base({
      params: [
        { id: "flavor", type: "enum", required: true, options: ["a", "b"], default: "a" },
        { id: "snippet", type: "code", language: "python" },
        { id: "count", type: "number", default: 2 },
      ],
    }),
  ],
  [
    "loop input warning",
    base({ inputs: [{ id: "seed", type: "md", loop: true, required: true }] }),
  ],
  [
    "mock against outputs",
    base({
      outputs: [{ id: "report", type: "md", filename: "report.md" }],
      mock: { summary: "ok", verdict: { issues: [] }, outputs: { report: { text: "x" } } },
    }),
  ],
  [
    "extraFiles output",
    base({
      outputs: [
        {
          id: "report",
          type: "md",
          filename: "report.md",
          extraFiles: [{ kind: "image", glob: "img/*.png" }],
        },
      ],
    }),
  ],
  ["void output with filename", base({ outputs: [{ id: "v", type: "void", filename: "v.md" }] })],
  [
    "void output with extraFiles",
    base({
      outputs: [{ id: "v", type: "void", extraFiles: [{ kind: "image", glob: "img/*.png" }] }],
    }),
  ],
  ["array port entry", base({ inputs: [["x"]] })],
  ["param id await is port-only reserved", base({ params: [{ id: "await", type: "string" }] })],

  ["non-object", null],
  ["empty", {}],
  ["bad key", base({ key: "bad key" })],
  ["bad metaVersion", base({ metaVersion: 1 })],
  ["bad order", base({ order: "nope" })],
  ["bad createdBy", base({ createdBy: 5 })],
  ["bad runtime", base({ runtime: "ruby" })],
  ["node without file", base({ file: undefined })],
  ["file path", base({ file: "dir/run.mjs" })],
  ["platform unknown", base({ file: { default: "run.mjs", plan9: "x" } })],
  ["platform without default", base({ file: { win32: "run.mjs" } })],
  ["command on node", base({ command: "echo hi" })],
  ["shell without program", base({ runtime: "shell", file: undefined })],
  ["params not array", base({ params: {} })],
  ["param not object", base({ params: ["x"] })],
  ["bad param id", base({ params: [{ id: "Bad", type: "string" }] })],
  [
    "duplicate param",
    base({
      params: [
        { id: "a", type: "string" },
        { id: "a", type: "string" },
      ],
    }),
  ],
  ["bad param type", base({ params: [{ id: "a", type: "wat" }] })],
  ["enum without options", base({ params: [{ id: "a", type: "enum", options: [] }] })],
  ["code without language", base({ params: [{ id: "a", type: "code" }] })],
  ["bad default", base({ params: [{ id: "a", type: "number", default: "x" }] })],
  ["timeout too low", base({ timeoutMs: 500 })],
  ["timeout too high", base({ timeoutMs: 90000000 })],
  ["bad exitCodes", base({ exitCodes: { clean: [0] } })],
  [
    "exitCodes both",
    base({ runtime: "shell", command: "x", exitCodes: { clean: [0, 1], blocking: [1] } }),
  ],
  ["exitCodes on node", base({ exitCodes: { clean: [0], blocking: [1] } })],
  ["bad verdict", base({ verdict: { filename: "dir/v.json" } })],
  ["bad ports literal", base({ ports: "sidecar" })],
  ["config ports exclusive", base({ ports: "config", defaultPorts: { inputs: [], outputs: [] } })],
  ["config ports missing", base({ ports: "config", inputs: undefined, outputs: undefined })],
  ["reserved await input", base({ inputs: [{ id: "await", type: "md" }] })],
  ["bad input id", base({ inputs: [{ id: "Bad", type: "md" }] })],
  [
    "duplicate input",
    base({
      inputs: [
        { id: "a", type: "md" },
        { id: "a", type: "md" },
      ],
    }),
  ],
  ["input type any", base({ inputs: [{ id: "a", type: "any" }] })],
  ["script prompt field", base({ inputs: [{ id: "a", type: "md", directive: "x" }] })],
  ["output without filename", base({ outputs: [{ id: "o", type: "md" }] })],
  [
    "output bad when",
    base({ outputs: [{ id: "o", type: "md", filename: "o.md", when: "later" }] }),
  ],
  [
    "output when without verdict",
    base({ outputs: [{ id: "o", type: "md", filename: "o.md", when: "blocking" }] }),
  ],
  [
    "shared filename types",
    base({
      outputs: [
        { id: "a", type: "md", filename: "x.md" },
        { id: "b", type: "json", filename: "x.md" },
      ],
    }),
  ],
  ["bad store", base({ outputs: [{ id: "o", type: "md", filename: "o.md", store: "elsewhere" }] })],
  [
    "bad extraFiles",
    base({
      outputs: [
        { id: "o", type: "md", filename: "o.md", extraFiles: [{ kind: "Bad", glob: "x/*.png" }] },
      ],
    }),
  ],
  [
    "mock output unknown",
    base({
      outputs: [{ id: "o", type: "md", filename: "o.md" }],
      mock: { outputs: { missing: { text: "x" } } },
    }),
  ],
]

const normalize = (raw) => {
  const warnings = []
  const baselineResult = baseline.normalizeScriptMeta(raw, {
    warn: (message) => warnings.push(message),
  })

  return { errors: baselineResult.errors, warnings, meta: baselineResult.meta }
}

/** Structural equality: object keys compare as a SET (order-insensitive, and an
 *  own key holding `undefined` is distinct from an absent key, so a silently
 *  dropped optional field fails); arrays compare in order — error lists must
 *  match the baseline order. */
const sameList = (left, right) => {
  if (left.length !== right.length) {
    return false
  }

  for (let index = 0; index < left.length; index += 1) {
    if (!same(left[index], right[index])) {
      return false
    }
  }

  return true
}

const sameObject = (left, right) => {
  const leftKeys = Object.keys(left)

  if (leftKeys.length !== Object.keys(right).length) {
    return false
  }

  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || !same(left[key], right[key])) {
      return false
    }
  }

  return true
}

/** Structural equality: object keys compare as a SET (order-insensitive, and an
 *  own key holding `undefined` is distinct from an absent key, so a silently
 *  dropped optional field fails); arrays compare in order — error lists must
 *  match the baseline order. */
const same = (left, right) => {
  if (left === right) {
    return true
  }

  if (left === null || right === null) {
    return false
  }

  if (typeof left !== "object" || typeof right !== "object") {
    return false
  }

  if (Array.isArray(left) !== Array.isArray(right)) {
    return false
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    return sameList(left, right)
  }

  return sameObject(left, right)
}

let failed = 0

for (const [name, raw] of corpus) {
  const expected = normalize(structuredClone(raw))
  const actual = ours.normalizeScriptMeta(structuredClone(raw))
  const errorsOk = same(expected.errors, actual.errors)
  const warningsOk = same(expected.warnings, actual.warnings)
  const metaOk = same(expected.meta, actual.meta)

  if (!errorsOk || !warningsOk || !metaOk) {
    failed += 1
    console.log(`FAIL ${name}`)
    if (!errorsOk) {
      console.log(
        `  errors baseline=${JSON.stringify(expected.errors)} ours=${JSON.stringify(actual.errors)}`,
      )
    }

    if (!warningsOk) {
      console.log(
        `  warnings baseline=${JSON.stringify(expected.warnings)} ours=${JSON.stringify(actual.warnings)}`,
      )
    }

    if (!metaOk) {
      console.log(
        `  meta baseline=${JSON.stringify(expected.meta)} ours=${JSON.stringify(actual.meta)}`,
      )
    }
  }
}

console.log(
  `script-meta differential: ${corpus.length - failed}/${corpus.length} corpus sidecars match (errors + warnings + meta)`,
)
process.exit(failed === 0 ? 0 : 1)
