// V3/V8 key-and-type parity rows (T1.11, issue #6): an empty keyed-kind key is
// V3, and the or-output rows need a real `or` card the base corpus does not
// carry. They live here (importing the shared builders) so the base fixture home
// stays inside its 300-line scripts cap — the same split convention as the
// session and role-review corpora. These rows carry the optional T1.13
// `expected` block (exact V3/V8 issues, including the honest-mismatch message
// payload); see PARITY_HARNESS.md §7.1.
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
]

export { typeFixtures }
