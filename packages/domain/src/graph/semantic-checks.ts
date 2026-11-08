import type { GraphNode, GraphWire } from "@worca-next/contracts"
import { checkUnknownConfig } from "./config-rules.ts"
import { checkAwaitAll, checkExpands } from "./inputs-rules.ts"
import { checkAgentConfig, checkOnExhausted } from "./agent-config-rules.ts"
import { checkDoubleFire, checkReachability } from "./reachability-rules.ts"
import { checkRoleReview } from "./role-review-rules.ts"
import { checkScriptConfig } from "./script-config-rules.ts"
import {
  checkSessionConsecutive,
  checkSessionFansOut,
  checkSessionIds,
  checkSessionLoopCrossing,
  checkSessionSettings,
  checkSessionSizes,
} from "./session-rules.ts"
import { sessionsOf, type SessionSpec } from "./sessions.ts"
import { checkBlockingTerminals, checkEndNode, checkTaskNode } from "./terminal-rules.ts"
import { isObject, type AddIssue, type PortsResolution } from "./types.ts"
import type { LoopClassification } from "./loops.ts"

interface SemanticInput {
  readonly nodes: GraphNode[]
  readonly wires: GraphWire[]
  readonly portsOf: (nodeId: string) => PortsResolution | undefined
  readonly wiredInputs: ReadonlySet<string>
  readonly loops: LoopClassification
}

interface RunInput extends SemanticInput {
  readonly tpl: Record<string, unknown>
}

interface SessionContext {
  readonly sessions: readonly SessionSpec[]
  readonly settings: Readonly<Record<string, unknown>>
}

/** The session derivation V17 and V25–V30 share: roles are derived once per validation. */
const sessionContextOf = (input: RunInput): SessionContext => {
  const settings = isObject(input.tpl.sessions) ? input.tpl.sessions : {}

  return {
    sessions: sessionsOf({ nodes: input.nodes, wires: input.wires, loops: input.loops, settings }),
    settings,
  }
}

const runCoreChecks = (input: SemanticInput, context: SessionContext, add: AddIssue): void => {
  const { nodes, wires, portsOf, wiredInputs, loops } = input

  checkExpands({ nodes, portsOf }, add)
  checkReachability({ nodes, portsOf, liveWires: loops.liveWires }, add)
  checkAwaitAll({ nodes, portsOf, wiredInputs, loopInputs: loops.loopInputs }, add)
  checkUnknownConfig({ nodes, wires, sessions: context.sessions, settings: context.settings }, add)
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
}

const runSessionChecks = (input: SemanticInput, context: SessionContext, add: AddIssue): void => {
  const { nodes, wires, portsOf, wiredInputs, loops } = input

  checkSessionIds({ nodes }, add)
  checkSessionSizes({ sessions: context.sessions }, add)

  checkSessionConsecutive(
    {
      nodes,
      wires,
      portsOf,
      wiredInputs,
      loops,
      sessions: context.sessions,
      settings: context.settings,
    },
    add,
  )

  checkSessionLoopCrossing({ wires, nodeById: loops.nodeById, sessions: context.sessions }, add)

  checkSessionFansOut(
    { portsOf, wiredInputs, nodeById: loops.nodeById, sessions: context.sessions },
    add,
  )

  checkSessionSettings({ sessions: context.sessions, settings: context.settings }, add)
}

/** V14–V31: inputs, reachability, barriers, config vocabulary, double-fire,
 *  terminals, script/agent config, role reviews, sessions. */
export const runSemanticChecks = (input: RunInput, add: AddIssue): void => {
  const context = sessionContextOf(input)

  runCoreChecks(input, context, add)
  runSessionChecks(input, context, add)
  checkRoleReview({ nodes: input.nodes }, add)
}
