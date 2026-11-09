import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { checkCycleBudgets, checkLoopEntry } from "./cycles-rules.ts"
import { checkFlowArity, checkVerdictWiring } from "./flow-rules.ts"
import type { LoopClassification } from "./loops.ts"
import type { AddIssue, PortsResolution, ValidationLimits } from "./types.ts"

/** V10–V13: loop budgets, loop entry, gate arity and verdict wiring. */
export const runLoopChecks = (
  input: {
    nodes: GraphNode[]
    wires: GraphWire[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    wiredInputs: ReadonlySet<string>
    limits: ValidationLimits
    loops: LoopClassification
  },
  add: AddIssue,
): void => {
  const { nodes, wires, portsOf, wiredInputs, limits, loops } = input

  checkCycleBudgets(
    { cycles: loops.cycles, liveWires: loops.liveWires, loopWireIds: loops.loopWireIds },
    add,
  )

  checkLoopEntry(
    { cycles: loops.cycles, portsOf, loopInputs: loops.loopInputs, inbound: loops.inbound },
    add,
  )

  checkFlowArity({ nodes, portsOf, wiredInputs, liveWires: loops.liveWires, wires, limits }, add)
  checkVerdictWiring({ nodes, portsOf, wires, loopWireIds: loops.loopWireIds }, add)
}
