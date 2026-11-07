import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { checkUnknownConfig } from "./config-rules.ts"
import { checkAwaitAll, checkExpands } from "./inputs-rules.ts"
import { checkAgentConfig, checkOnExhausted } from "./agent-config-rules.ts"
import { checkDoubleFire, checkReachability } from "./reachability-rules.ts"
import { checkRoleReview } from "./role-review-rules.ts"
import { checkScriptConfig } from "./script-config-rules.ts"
import { checkBlockingTerminals, checkEndNode, checkTaskNode } from "./terminal-rules.ts"
import type { LoopClassification } from "./loops.ts"
import type { AddIssue, PortsResolution } from "./types.ts"

/** V14–V24 and V31: inputs, reachability, barriers, config vocabulary, double-fire, terminals, script config, agent config, role reviews. */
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

  checkBlockingTerminals(
    {
      liveWires: loops.liveWires,
      nodeById: loops.nodeById,
      portsOf,
      loopInputs: loops.loopInputs,
    },
    add,
  )

  checkTaskNode({ nodes, portsOf, liveWires: loops.liveWires }, add)
  checkEndNode({ nodes, portsOf, wiredInputs }, add)
  checkScriptConfig({ nodes, portsOf, wiredInputs }, add)
  checkAgentConfig({ nodes, portsOf }, add)
  checkOnExhausted({ wires, loopWireIds: loops.loopWireIds }, add)
  checkRoleReview({ nodes }, add)
}
