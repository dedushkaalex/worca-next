// V4 script-sidecar rows (T1.7): the unported-card `configPorts*` sentences and
// the python `runtimeMissing` gate. Kept out of the base corpus (at the
// 300-line scripts cap); imports the shared builders.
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
  fx("V4 script config ports missing", withScript(), unported({ configPortsMissing: true })),
  fx("V4 script config ports invalid", withScript(), unported({ configPortsInvalid: true })),
  fx("V4 python runtime missing", withScript(), {
    n_script: {
      known: true,
      ported: true,
      inputs: [],
      outputs: [out("report", "json")],
      meta: { placeable: true, runtime: "python", runtimeMissing: true },
    },
  }),
  fx("clean V4 script ports", withScript(), { n_script: BASE_PORTS.n_script }),
]

export { scriptFixtures }
