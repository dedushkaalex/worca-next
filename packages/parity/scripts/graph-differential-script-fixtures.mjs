// V4 script-sidecar rows (T1.7): the unported-card `configPorts*` sentences and
// the python `runtimeMissing` gate. Kept out of the base corpus (at the
// 300-line scripts cap); imports the shared builders. The configPorts* rows
// carry the optional T1.13 `expected` block (exact messages + the `incomplete`
// payload); the python row stays in legacy code-set mode because its baseline
// sentence is host-dependent. See PARITY_HARNESS.md §7.1.
import { BASE_PORTS, fx, out, scriptNode, valid } from "./graph-differential-fixtures.mjs"

const withScript = () => ({ ...valid, nodes: [...valid.nodes, scriptNode] })

const unported = (meta) => ({
  n_script: {
    known: true,
    ported: false,
    inputs: [],
    outputs: [],
    meta: { placeable: true, ...meta },
  },
})

const scriptFixtures = [
  fx("V4 script config ports missing", withScript(), unported({ configPortsMissing: true }), {
    errors: [
      {
        code: "V4",
        message: 'script "report" takes its ports per card — add them in the inspector',
        nodeId: "n_script",
        incomplete: true,
      },
    ],
    warnings: [
      { code: "V15", message: "node 'n_script' is unreachable from any entry", nodeId: "n_script" },
    ],
  }),
  fx("V4 script config ports invalid", withScript(), unported({ configPortsInvalid: true }), {
    errors: [
      {
        code: "V4",
        message: 'script "report" has invalid ports in its config — fix them in the inspector',
        nodeId: "n_script",
      },
    ],
    warnings: [
      { code: "V15", message: "node 'n_script' is unreachable from any entry", nodeId: "n_script" },
    ],
  }),
  // Legacy code-set mode on purpose: the baseline sentence embeds a HOST probe
  // ("none found on this machine"), so freezing it would make parity depend on
  // whether python >= 3.8 is discoverable on the machine running the gate.
  fx("V4 python runtime missing", withScript(), {
    n_script: {
      known: true,
      ported: true,
      inputs: [],
      outputs: [out("report", "json")],
      meta: { placeable: true, runtime: "python", runtimeMissing: true },
    },
  }),
  fx(
    "clean V4 script ports",
    withScript(),
    { n_script: BASE_PORTS.n_script },
    { errors: [], warnings: [] },
  ),
]

export { scriptFixtures }
