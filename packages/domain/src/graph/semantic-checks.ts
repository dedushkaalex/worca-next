import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { checkUnknownConfig } from "./config-rules.ts"
import { checkAwaitAll, checkExpands } from "./inputs-rules.ts"
import { checkDoubleFire, checkReachability } from "./reachability-rules.ts"
import type { LoopClassification } from "./loops.ts"
import type { AddIssue, PortsResolution } from "./types.ts"

/** V14–V18: expands inputs, reachability, awaitAll barriers, config vocabulary, double-fire. */
export const runSemanticChecks = (
  input: {
    nodes: GraphNode[]
    wires: GraphWire[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
    loops: LoopClassification
  },
  add: AddIssue,
): void => {
  const { nodes, wires, portsOf, wiredInputs, loops } = input

  checkExpands({ nodes, portsOf }, add)
  checkReachability({ nodes, portsOf, liveWires: loops.liveWires }, add)
  checkAwaitAll({ nodes, portsOf, wiredInputs, loopInputs: loops.loopInputs }, add)
  checkUnknownConfig({ nodes, wires }, add)
  checkDoubleFire({ nodes, portsOf, inbound: loops.inbound, loopInputs: loops.loopInputs }, add)
}
