// Script sidecar differential corpus (T1.7): raw sidecars that cover every
// normalizer branch — defaults, ports/config, params, runtime program rules,
// platform maps, exit codes, verdict/mock, errors and warnings. Kept in a
// sibling module because the 300-line scripts cap applies to the runner too,
// the same split convention as the graph fixtures.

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
  ["order numeric string (baseline Number coercion)", base({ order: "5" })],
  ["order null (baseline Number coercion)", base({ order: null })],
  ["order true (baseline Number coercion)", base({ order: true })],
  [
    "enum options with a non-string entry",
    base({
      params: [{ id: "flavor", type: "enum", options: ["a", 5] }],
    }),
  ],

  [
    "mock with failed defaultPorts parse",
    base({
      ports: "config",
      inputs: undefined,
      outputs: undefined,
      defaultPorts: "broken",
      mock: { outputs: { report: { text: "x" } } },
    }),
  ],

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

export { base, corpus }
