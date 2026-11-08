// V3/V4/V7/V8 message and behavior parity rows (T1.11, issue #6). The or-output
// rows need a real `or` card, which the base corpus does not carry; they live
// here (importing the shared builders) so the base fixture home stays inside its
// 300-line scripts cap — the same split convention as the session and
// role-review corpora.
import { BASE_PORTS, fx, g, out, port, ports, valid, wire } from "./graph-differential-fixtures.mjs"

const orNode = (id) => ({ id, kind: "or", x: 300, y: 0 })

/** A two-input or card; its output is `any`, resolved through the inbound wires. */
const OR = ports([port("in1", "any"), port("in2", "any")], [out("out", "any")])

const plainOr = g(
  [orNode("n_or")],
  [
    valid.wires[0],
    wire("w2", "n_task", "task", "n_or", "in1"),
    wire("w3", "n_task", "task", "n_or", "in2"),
    wire("w4", "n_or", "out", "n_end", "result"),
  ],
)

const chainedOr = g(
  [orNode("n_or1"), orNode("n_or2")],
  [
    valid.wires[0],
    wire("w2", "n_task", "task", "n_or1", "in1"),
    wire("w3", "n_task", "task", "n_or1", "in2"),
    wire("w4", "n_or1", "out", "n_or2", "in1"),
    wire("w5", "n_task", "task", "n_or2", "in2"),
    wire("w6", "n_or2", "out", "n_end", "result"),
  ],
)

const typeFixtures = [
  fx("clean V8 or any out into md", plainOr, { ...BASE_PORTS, n_or: OR }),
  fx("clean V8 chained or any out into md", chainedOr, {
    ...BASE_PORTS,
    n_or1: OR,
    n_or2: OR,
  }),
]

export { typeFixtures }
