import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { isObject, resolvedPorts, type AddIssue, type PortsResolution } from "./types.ts"

/** The optional `config.approve` vocabulary, mirroring the baseline rule's local sets. */
const APPROVE_KEYS = new Set<string>(["kind", "port", "check", "agreed", "decisions", "coverage"])
const APPROVE_CHECKS = new Set<string>(["criteria"])
const MAX_QUESTIONS = 8
const MAX_NODE_MINUTES = 1440
const APPROVE_SHAPE = "must be { kind: 'plan', port: '<output port>' }"

type PortsOf = (nodeId: string) => PortsResolution | undefined

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

const hasPort = (ports: readonly Port[] | undefined, portId: string, type: PortType): boolean =>
  ports?.some((port) => port.id === portId && port.type === type) ?? false

/** The `approve` key vocabulary: unknown keys and the `check` discriminator. */
const approveKeyMessages = (id: string, approve: Record<string, unknown>): string[] => {
  const messages: string[] = []
  const unknown = Object.keys(approve).filter((key) => !APPROVE_KEYS.has(key))

  if (unknown.length > 0) {
    messages.push(`node '${id}' config.approve has unknown key(s): ${unknown.join(", ")}`)
  }

  const check = approve.check

  if (check !== undefined && (typeof check !== "string" || !APPROVE_CHECKS.has(check))) {
    messages.push(`node '${id}' config.approve.check must be 'criteria'`)
  }

  return messages
}

/** `approve.agreed`/`coverage` name md inputs of the node (extra inputs included). */
const approveInputMessages = (
  id: string,
  approve: Record<string, unknown>,
  ports: PortsResolution | undefined,
): string[] => {
  const messages: string[] = []

  for (const key of ["agreed", "coverage"]) {
    const value = approve[key]

    if (value === undefined) {
      continue
    }

    if (typeof value !== "string" || !value) {
      messages.push(`node '${id}' config.approve.${key} must name an md input`)
    } else if (ports !== undefined && !hasPort(ports.inputs, value, "md")) {
      messages.push(
        `node '${id}' config.approve.${key} '${value}' is not an md input of this agent`,
      )
    }
  }

  return messages
}

/** `approve.decisions` names a json output of the node. */
const approveDecisionMessages = (
  id: string,
  approve: Record<string, unknown>,
  ports: PortsResolution | undefined,
): string[] => {
  const decisions = approve.decisions

  if (decisions === undefined) {
    return []
  }

  if (typeof decisions !== "string" || !decisions) {
    return [`node '${id}' config.approve.decisions must name a json output`]
  }

  if (ports !== undefined && !hasPort(ports.outputs, decisions, "json")) {
    return [
      `node '${id}' config.approve.decisions '${decisions}' is not a json output of this agent`,
    ]
  }

  return []
}

const checkApprove = (
  input: {
    readonly node: GraphNode
    readonly approve: unknown
    readonly ports: PortsResolution | undefined
  },
  add: AddIssue,
): void => {
  const { node, approve, ports } = input

  if (!isObject(approve)) {
    add("V23", `node '${node.id}' config.approve ${APPROVE_SHAPE}`, { nodeId: node.id })

    return
  }

  const port = approve.port

  if (approve.kind !== "plan" || typeof port !== "string" || !port) {
    add("V23", `node '${node.id}' config.approve ${APPROVE_SHAPE}`, { nodeId: node.id })
  } else if (ports !== undefined && !hasPort(ports.outputs, port, "md")) {
    add(
      "V23",
      `node '${node.id}' config.approve.port '${port}' is not an md output of this agent`,
      {
        nodeId: node.id,
      },
    )
  }

  for (const message of [
    ...approveKeyMessages(node.id, approve),
    ...approveInputMessages(node.id, approve, ports),
    ...approveDecisionMessages(node.id, approve, ports),
  ]) {
    add("V23", message, { nodeId: node.id })
  }
}

const checkAgentQuestions = (
  node: GraphNode,
  config: Record<string, unknown>,
  add: AddIssue,
): void => {
  const { maxQuestions, promptHints } = config

  if (
    maxQuestions !== undefined &&
    (!isInteger(maxQuestions) || maxQuestions < 1 || maxQuestions > MAX_QUESTIONS)
  ) {
    add(
      "V23",
      `node '${node.id}' config.maxQuestions must be an integer from 1 to ${MAX_QUESTIONS}`,
      {
        nodeId: node.id,
      },
    )
  }

  if (promptHints !== undefined && typeof promptHints !== "string") {
    add("V23", `node '${node.id}' config.promptHints must be a string`, { nodeId: node.id })
  }
}

const checkAgentLimits = (
  node: GraphNode,
  config: Record<string, unknown>,
  add: AddIssue,
): void => {
  for (const key of ["timeLimitMinutes", "idleLimitMinutes"]) {
    const value = config[key]

    if (value !== undefined && (!isFiniteNumber(value) || value <= 0 || value > MAX_NODE_MINUTES)) {
      add(
        "V23",
        `node '${node.id}' config.${key} must be a number of minutes above 0 and at most ${MAX_NODE_MINUTES}`,
        { nodeId: node.id },
      )
    }
  }

  if (config.verdictOptional !== undefined && typeof config.verdictOptional !== "boolean") {
    add("V23", `node '${node.id}' config.verdictOptional must be true or false`, {
      nodeId: node.id,
    })
  }
}

/** V23: the agent approval stop and the Clarify cap — shape it before the graph runs. */
export const checkAgentConfig = (
  input: { readonly nodes: readonly GraphNode[]; readonly portsOf: PortsOf },
  add: AddIssue,
): void => {
  for (const node of input.nodes) {
    if (node.kind !== "agent" || !isObject(node.config)) {
      continue
    }

    const config = node.config
    const ports = resolvedPorts(input.portsOf, node.id)

    if (config.approve !== undefined) {
      checkApprove({ node, approve: config.approve, ports }, add)
    }

    checkAgentQuestions(node, config, add)
    checkAgentLimits(node, config, add)
  }
}

/** V24: what a spent loop budget does — `clean` continues, `gate` asks the person. */
export const checkOnExhausted = (
  input: { readonly wires: readonly GraphWire[]; readonly loopWireIds: ReadonlySet<string> },
  add: AddIssue,
): void => {
  for (const wire of input.wires) {
    const mode = wire.config?.onExhausted

    if (mode === undefined) {
      continue
    }

    if (mode !== "clean" && mode !== "gate") {
      add(
        "V24",
        `wire '${wire.id}' onExhausted must be 'clean' or 'gate' (got ${JSON.stringify(mode)})`,
        { wireId: wire.id },
      )
    }

    if (!input.loopWireIds.has(wire.id)) {
      add("V24", `wire '${wire.id}' carries onExhausted but is not a loop wire`, {
        wireId: wire.id,
      })
    }
  }
}
