// V3/V8 key-and-type parity rows (T1.11, issue #6): an empty keyed-kind key is
// V3, and the or-output rows need a real `or` card the base corpus does not
// carry. They live here (importing the shared builders) so the base fixture home
// stays inside its 300-line scripts cap — the same split convention as the
// session and role-review corpora. The V3/V8 rows carry the optional T1.13
// `expected` block (exact issues, including the honest-mismatch message
// payload); the T1.12 V12/v5-invalid rows below keep the legacy code-set
// comparison. See PARITY_HARNESS.md §7.1.
import {
  BASE_PORTS,
  agent,
  end,
  fx,
  g,
  md,
  out,
  port,
  ports,
  task,
  valid,
  wire,
} from "./graph-differential-fixtures.mjs"

const orNode = (id) => ({ id, kind: "or", x: 300, y: 0 })

/** A two-input or card; its output is `any`, resolved through the inbound wires. */
const OR = ports([port("in1", "any"), port("in2", "any")], [out("out", "any")])

/** The base trunk bound by explicit ids, not by position in the shared builder. */
const TRUNK_IN = wire("w1", "n_task", "task", "n_agent", "task")
const TRUNK_OUT = wire("w2", "n_agent", "plan", "n_end", "result")

const plainOr = g(
  [orNode("n_or")],
  [
    TRUNK_IN,
    wire("w2", "n_task", "task", "n_or", "in1"),
    wire("w3", "n_task", "task", "n_or", "in2"),
    wire("w4", "n_or", "out", "n_end", "result"),
  ],
)

const chainedOr = g(
  [orNode("n_or1"), orNode("n_or2")],
  [
    TRUNK_IN,
    wire("w2", "n_task", "task", "n_or1", "in1"),
    wire("w3", "n_task", "task", "n_or1", "in2"),
    wire("w4", "n_or1", "out", "n_or2", "in1"),
    wire("w5", "n_task", "task", "n_or2", "in2"),
    wire("w6", "n_or2", "out", "n_end", "result"),
  ],
)

/** Honest mismatch: the or resolves to json, so its any output cannot feed an md input (V8). */
const jsonOr = g(
  [
    { id: "n_js1", kind: "agent", key: "js1", x: 300, y: 0 },
    { id: "n_js2", kind: "agent", key: "js2", x: 300, y: 0 },
    orNode("n_or"),
    { id: "n_sink", kind: "agent", key: "sink", x: 500, y: 0 },
  ],
  [
    TRUNK_IN,
    TRUNK_OUT,
    wire("w3", "n_js1", "out", "n_or", "in1"),
    wire("w4", "n_js2", "out", "n_or", "in2"),
    wire("w5", "n_or", "out", "n_sink", "in1"),
  ],
)

/** V5-invalid: n_x.in1 is fed BOTH by a declared md wire and by a wire from an
 *  UNDECLARED output port of another or (whose own inbound resolves json — V7
 *  covers the double inbound). Baseline V12 walks the declared-port `liveWires`,
 *  so the undeclared wire is invisible and no heterogeneity is reported; the
 *  pre-T1.12 port walked every wire, followed the bad source and invented a
 *  json-vs-md V12. */
const undeclaredOrSource = g(
  [
    { id: "n_js", kind: "agent", key: "js", x: 300, y: 0 },
    { id: "n_js2", kind: "agent", key: "js2", x: 300, y: 0 },
    orNode("n_y"),
    { id: "n_a", kind: "agent", key: "a", x: 300, y: 0 },
    { id: "n_b", kind: "agent", key: "b", x: 300, y: 0 },
    orNode("n_x"),
  ],
  [
    ...valid.wires,
    wire("w3", "n_js", "out", "n_y", "in1"),
    wire("w4", "n_y", "nope", "n_x", "in1"),
    wire("w5", "n_a", "out", "n_x", "in1"),
    wire("w6", "n_b", "out", "n_x", "in2"),
    wire("w7", "n_js2", "out", "n_y", "in2"),
  ],
)

/** Genuine heterogeneity across DECLARED source ports still yields V12. */
const declaredHetero = g(
  [
    orNode("n_or"),
    { id: "n_md", kind: "agent", key: "md", x: 300, y: 0 },
    { id: "n_json", kind: "agent", key: "json", x: 300, y: 0 },
  ],
  [
    ...valid.wires,
    wire("w3", "n_md", "out", "n_or", "in1"),
    wire("w4", "n_json", "out", "n_or", "in2"),
  ],
)

/** Baseline `!n.key`: an empty key on a keyed kind is V3. */
const emptyKey = { ...valid, nodes: [task, { ...agent, key: "" }, end] }

const typeFixtures = [
  fx("V3 empty key", emptyKey, BASE_PORTS, {
    errors: [{ code: "V3", message: "agent node 'n_agent' must declare a key", nodeId: "n_agent" }],
    warnings: [],
  }),
  fx(
    "clean V8 or any out into md",
    plainOr,
    { ...BASE_PORTS, n_or: OR },
    { errors: [], warnings: [] },
  ),
  fx(
    "V8 or resolved json into md",
    jsonOr,
    {
      ...BASE_PORTS,
      n_js1: ports([], [out("out", "json")]),
      n_js2: ports([], [out("out", "json")]),
      n_or: OR,
      n_sink: ports([md("in1")], []),
    },
    {
      errors: [
        {
          code: "V8",
          message: "wire 'w5' type mismatch: json -> md (n_or.out -> n_sink.in1)",
          wireId: "w5",
        },
      ],
      warnings: [],
    },
  ),
  fx(
    "clean V8 chained or any out into md",
    chainedOr,
    { ...BASE_PORTS, n_or1: OR, n_or2: OR },
    { errors: [], warnings: [] },
  ),
  fx("V12 heterogeneous declared or inputs", declaredHetero, {
    ...BASE_PORTS,
    n_or: OR,
    n_md: ports([], [out("out", "md")]),
    n_json: ports([], [out("out", "json")]),
  }),
  fx("V5 undeclared or output into an or", undeclaredOrSource, {
    ...BASE_PORTS,
    n_js: ports([], [out("out", "json")]),
    n_js2: ports([], [out("out", "json")]),
    n_y: OR,
    n_a: ports([], [out("out", "md")]),
    n_b: ports([], [out("out", "md")]),
    n_x: OR,
  }),
]

export { typeFixtures }
