// V22 script-config rows (T1.4b), moved out of the base corpus (at the
// 300-line scripts cap) and converted to the T1.13 optional `expected` block:
// every row freezes the exact V22 issues (code+message+nodeId) so message drift
// in `script-config-rules.ts` fails the differential. Row contract:
// [name, template, portOverrides?, expected?] — see PARITY_HARNESS.md §7.1.
import { fx, out, port, ports, scriptNode, valid, wire } from "./graph-differential-fixtures.mjs"

const V22_OUTPUTS = [out("report", "json"), out("done", "void")]
const jsonAgent = { id: "n_json", kind: "agent", key: "json", x: 300, y: 0 }
/** The engine-owned params port a `paramsPort: true` script resolves. */
const engineParams = port("params", "json", { engine: "params" })
const scriptMeta = (params, extra = {}) => ({ params, ...extra })
const v22Spec = (meta, inputs = [], outputs = V22_OUTPUTS) => ({
  n_script: ports(inputs, outputs, meta),
})
const tplV22 = (config) => ({ ...valid, nodes: [...valid.nodes, { ...scriptNode, config }] })
const tplV22Wired = (config) => ({
  ...valid,
  nodes: [...valid.nodes, { ...scriptNode, config }, jsonAgent],
  wires: [...valid.wires, wire("w3", "n_json", "out", "n_script", "params")],
})
const V22_REQUIRED = [
  { id: "count", type: "number", required: true },
  { id: "flavor", type: "enum", required: true, options: ["a", "b"] },
]

const SCRIPT = "n_script"
const V15_SCRIPT = [
  { code: "V15", message: `node '${SCRIPT}' is unreachable from any entry`, nodeId: SCRIPT },
]

const v22Fixtures = [
  fx(
    "V22 bad script params",
    tplV22({ params: { nope: 1, count: "2" } }),
    v22Spec(scriptMeta(V22_REQUIRED)),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' is missing required param 'flavor'`,
          nodeId: SCRIPT,
          incomplete: true,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' param 'count': must be a finite number (got "2")`,
          nodeId: SCRIPT,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' sets unknown param 'nope' — script "report" declares count, flavor`,
          nodeId: SCRIPT,
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "V22 bad paramsPort over a declared params input",
    tplV22({ paramsPort: true }),
    v22Spec(scriptMeta([{ id: "q", type: "string" }]), [port("params", "json")]),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' enables paramsPort but script "report" already declares an input named 'params'`,
          nodeId: SCRIPT,
        },
      ],
      warnings: V15_SCRIPT,
    },
  ),
  fx(
    "V22 config.ports on a sidecar script",
    tplV22({ ports: { inputs: [], outputs: [] } }),
    v22Spec(scriptMeta([{ id: "q", type: "string" }])),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' carries config.ports but script "report" declares its ports in its sidecar`,
          nodeId: SCRIPT,
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "V22 bad mock summary and output",
    tplV22({ mock: { summary: 1, outputs: { missing: { text: "x" } } } }),
    v22Spec(scriptMeta([{ id: "q", type: "string" }])),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.outputs.missing: not a declared output port`,
          nodeId: SCRIPT,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.summary must be a string`,
          nodeId: SCRIPT,
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "V22 timeout above the 24h cap",
    tplV22({ timeoutMs: 90000000 }),
    v22Spec(scriptMeta([{ id: "q", type: "string" }])),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' timeoutMs must be at most 86400000 ms (24 h) (got 90000000)`,
          nodeId: SCRIPT,
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "V22 bad mock against declared outputs",
    tplV22({
      mock: { verdict: { issues: "x" }, outputs: { missing: "x", done: {}, report: "x" } },
    }),
    v22Spec(scriptMeta([])),
    {
      errors: [
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.outputs.done: void ports carry no text`,
          nodeId: SCRIPT,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.outputs.missing: not a declared output port`,
          nodeId: SCRIPT,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.outputs.report: must be { text: string }`,
          nodeId: SCRIPT,
        },
        {
          code: "V22",
          message: `script node '${SCRIPT}' config.mock: mock.verdict must be { issues: [...] }`,
          nodeId: SCRIPT,
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "clean V22 script config",
    tplV22({
      params: { count: 2 },
      mock: { summary: "ok", verdict: { issues: [] }, outputs: { report: { text: "x" } } },
      timeoutMs: 60000,
    }),
    v22Spec(
      scriptMeta([
        { id: "count", type: "number", required: true },
        { id: "note", type: "string", required: true, default: "hi" },
      ]),
    ),
    { errors: [], warnings: [] },
  ),
  fx(
    "clean V22 paramsPort with a wired params input",
    tplV22Wired({ paramsPort: true }),
    {
      ...v22Spec(scriptMeta([{ id: "count", type: "number", required: true }]), [engineParams]),
      n_json: ports([], [out("out", "json")]),
    },
    { errors: [], warnings: [] },
  ),
]

export { v22Fixtures }
