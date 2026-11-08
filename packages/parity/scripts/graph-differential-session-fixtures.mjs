// Differential session fixtures (V25–V30) plus the V17 session-settings row.
// Split from graph-differential-fixtures.mjs to stay inside the 300-line cap;
// the builders are imported from there, so every row is still declared once.
// The V31 provider rows live in graph-differential-role-review-fixtures.mjs.
// Rows may carry the optional T1.13 `expected` block (exact issues per sink);
// absent keeps the legacy code-set comparison — see PARITY_HARNESS.md §7.1.
import {
  BLOCKING_OUT,
  BLOCKING_VERDICT,
  PLAN,
  fx,
  md,
  out,
  peer,
  port,
  ports,
  scriptNode,
  valid,
  wire,
} from "./graph-differential-fixtures.mjs"

const SID_ONE = "s_aaaaaaa1"
const SID_TWO = "s_bbbbbbb2"
const FIVE = ["n_s1", "n_s2", "n_s3", "n_s4", "n_s5"]
const sessionAgent = (id, sid, config = {}) => ({
  ...peer(id),
  config: { ...config, session: sid },
})
const chainPortsOf = (ids) =>
  Object.fromEntries(
    ids.map((id, index) => [
      id,
      index === 0 ? ports([md("seed")], [out("out", "md")]) : ports([md("in")], [out("out", "md")]),
    ]),
  )
/** `ids` chained under one sid; `n_task.task` seeds the first, so V15 stays quiet. */
const sessionChain = (ids, sid) => ({
  ...valid,
  nodes: [...valid.nodes, ...ids.map((id) => sessionAgent(id, sid))],
  wires: [
    ...valid.wires,
    wire("ws", "n_task", "task", ids[0], "seed"),
    ...ids.slice(1).map((id, index) => wire(`wc${index}`, ids[index], "out", id, "in")),
  ],
})

const sessionFixtures = [
  fx(
    "V25 bad session membership",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        sessionAgent("n_m1", "nope"),
        { ...scriptNode, id: "n_m2", config: { session: SID_ONE } },
        { id: "n_m3", kind: "and", config: { session: SID_TWO }, x: 300, y: 0 },
      ],
    },
    {
      n_m1: ports([], PLAN),
      n_m2: ports([], [out("report", "json")]),
      n_m3: ports([], [out("out", "md")]),
    },
  ),
  fx("V26 oversized session", sessionChain(FIVE, SID_ONE), chainPortsOf(FIVE)),
  fx(
    "V26 lone member",
    { ...valid, nodes: [...valid.nodes, sessionAgent("n_l1", SID_TWO)] },
    { n_l1: ports([], PLAN) },
  ),
  fx(
    "V27 disconnected session",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_d1", SID_ONE), sessionAgent("n_d2", SID_ONE)],
      wires: [
        ...valid.wires,
        wire("wd1", "n_task", "task", "n_d1", "seed"),
        wire("wd2", "n_task", "task", "n_d2", "seed"),
      ],
    },
    {
      n_d1: ports([md("seed")], [out("out", "md")]),
      n_d2: ports([md("seed")], [out("out", "md")]),
    },
  ),
  fx(
    "V27 between outside card",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        sessionAgent("n_b1", SID_ONE),
        sessionAgent("n_b2", SID_ONE, { awaitAll: true }),
        peer("n_b3"),
      ],
      wires: [
        ...valid.wires,
        wire("wb1", "n_b1", "out", "n_b2", "in1"),
        wire("wb2", "n_b1", "out", "n_b3", "in"),
        wire("wb3", "n_b3", "out", "n_b2", "in2"),
      ],
    },
    {
      n_b1: ports([], [out("out", "md")]),
      n_b2: ports([md("in1"), md("in2", true)], PLAN),
      n_b3: ports([md("in")], [out("out", "md")]),
    },
  ),
  fx(
    "V28 crossing loop",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        sessionAgent("n_c1", SID_ONE),
        sessionAgent("n_c2", SID_ONE),
        peer("n_c3"),
      ],
      wires: [
        ...valid.wires,
        wire("wc1", "n_c1", "out", "n_c2", "in"),
        wire("wc2", "n_c2", "out", "n_c3", "in"),
        wire("wc3", "n_c3", "out", "n_c2", "back"),
      ],
    },
    {
      n_c1: ports([], [out("out", "md")]),
      n_c2: ports(
        [md("in", true), port("back", "md", { loop: true })],
        BLOCKING_OUT,
        BLOCKING_VERDICT,
      ),
      n_c3: ports([port("in", "md", { loop: true })], BLOCKING_OUT, BLOCKING_VERDICT),
    },
  ),
  fx(
    "V29 fan-out member",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        scriptNode,
        sessionAgent("n_f1", SID_ONE),
        sessionAgent("n_f2", SID_ONE),
      ],
      wires: [
        ...valid.wires,
        wire("wf1", "n_script", "report", "n_f1", "task"),
        wire("wf2", "n_f1", "out", "n_f2", "in"),
      ],
    },
    {
      n_f1: ports([port("task", "json", { required: true, expands: true })], [out("out", "md")]),
      n_f2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "V29 role-review member",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        sessionAgent("n_r1", SID_ONE, {
          roleReview: {
            target: "plan",
            sink: "refiner",
            roles: [{ key: "alpha", label: "Alpha" }],
          },
        }),
        sessionAgent("n_r2", SID_ONE),
      ],
      wires: [...valid.wires, wire("wr1", "n_r1", "out", "n_r2", "in")],
    },
    {
      n_r1: ports([], [out("out", "md")]),
      n_r2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "V30 bad session settings",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_t1", SID_ONE), sessionAgent("n_t2", SID_ONE)],
      wires: [...valid.wires, wire("wt1", "n_t1", "out", "n_t2", "in")],
      sessions: { [SID_ONE]: { mode: "sometimes", label: "", hostModel: "  ", hostEffort: 5 } },
    },
    {
      n_t1: ports([], [out("out", "md")]),
      n_t2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "V17 unknown session setting",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_u1", SID_ONE), sessionAgent("n_u2", SID_ONE)],
      wires: [...valid.wires, wire("wu1", "n_u1", "out", "n_u2", "in")],
      sessions: { [SID_ONE]: { label: "Pair", wat: true } },
    },
    {
      n_u1: ports([], [out("out", "md")]),
      n_u2: ports([md("in")], PLAN),
    },
  ),
  fx("orphan session settings are ignored (baseline parity)", {
    ...valid,
    sessions: { [SID_ONE]: { wat: true } },
  }),
  fx(
    "non-object sessions map is ignored (baseline parity)",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_o1", SID_ONE), sessionAgent("n_o2", SID_ONE)],
      wires: [...valid.wires, wire("wo1", "n_o1", "out", "n_o2", "in")],
      sessions: 5,
    },
    {
      n_o1: ports([], [out("out", "md")]),
      n_o2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "empty sessions map is ignored (baseline parity)",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_e1", SID_ONE), sessionAgent("n_e2", SID_ONE)],
      wires: [...valid.wires, wire("we1", "n_e1", "out", "n_e2", "in")],
      sessions: {},
    },
    {
      n_e1: ports([], [out("out", "md")]),
      n_e2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "clean V28 loop inside the closure",
    {
      ...valid,
      nodes: [...valid.nodes, sessionAgent("n_q1", SID_ONE), sessionAgent("n_q2", SID_ONE)],
      wires: [
        ...valid.wires,
        wire("wq1", "n_task", "task", "n_q1", "in"),
        wire("wq2", "n_q1", "out2", "n_q2", "in2"),
        wire("wq3", "n_q1", "out", "n_q2", "in"),
        wire("wq4", "n_q2", "out", "n_q1", "back"),
      ],
    },
    {
      n_q1: ports(
        [md("in"), port("back", "md", { loop: true })],
        [out("out", "md", { when: "blocking" }), out("out2", "md")],
        BLOCKING_VERDICT,
      ),
      n_q2: ports([port("in", "md", { loop: true }), md("in2")], BLOCKING_OUT, BLOCKING_VERDICT),
    },
  ),
  fx(
    "V29 invalid roleReview member is silent (V31 owns it)",
    {
      ...valid,
      nodes: [
        ...valid.nodes,
        sessionAgent("n_z1", SID_ONE, { roleReview: { target: "x" } }),
        sessionAgent("n_z2", SID_ONE),
      ],
      wires: [...valid.wires, wire("wz1", "n_z1", "out", "n_z2", "in")],
    },
    {
      n_z1: ports([], [out("out", "md")]),
      n_z2: ports([md("in")], PLAN),
    },
  ),
  fx(
    "clean sessions",
    {
      ...sessionChain(["n_k1", "n_k2"], SID_ONE),
      sessions: {
        [SID_ONE]: { label: "Pair", mode: "shared", hostModel: "m", hostEffort: "high" },
      },
    },
    chainPortsOf(["n_k1", "n_k2"]),
  ),
]

export { sessionFixtures }
