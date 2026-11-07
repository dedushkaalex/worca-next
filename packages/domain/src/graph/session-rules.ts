import {
  MAX_SESSION_MEMBERS,
  NODE_KINDS,
  SESSION_ID_RE,
  SESSION_LABEL_MAX,
  SESSION_MIN_MEMBERS,
  SESSION_MODES,
  type GraphNode,
  type GraphWire,
} from "@worca-next/contracts"
import type { LoopClassification } from "./loops.ts"
import { hasValidRoleReview } from "./role-review-rules.ts"
import { consecutiveIssue, type SessionModelInput, type SessionSpec } from "./sessions.ts"
import { isObject, type AddIssue, type PortsResolution } from "./types.ts"

const KINDS = new Set<string>(NODE_KINDS)

/** The characters a session label may not carry (baseline `CONTROL_RE`):
 *  C0/C1 controls plus the line and paragraph separators. */
const hasControl = (value: string): boolean => {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0

    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true
    }
  }

  return false
}

export interface SessionRuleInput {
  readonly nodes: readonly GraphNode[]
  readonly wires: readonly GraphWire[]
  readonly portsOf: (nodeId: string) => PortsResolution | undefined
  readonly wiredInputs: ReadonlySet<string>
  readonly loops: LoopClassification
  readonly sessions: readonly SessionSpec[]
  /** The RAW `template.sessions` map (defaults are filled per session). */
  readonly settings: Readonly<Record<string, unknown>>
}

/** V25: `config.session` must be a minted id, and only an agent may carry one. */
export const checkSessionIds = (input: { nodes: readonly GraphNode[] }, add: AddIssue): void => {
  for (const node of input.nodes) {
    const value = node.config?.session

    if (value === undefined || value === null) {
      continue
    }

    if (typeof value !== "string" || !SESSION_ID_RE.test(value)) {
      add(
        "V25",
        `node '${node.id}' config.session must be an id like 's_k3f9a2b1' (got ${JSON.stringify(value)})`,
        { nodeId: node.id },
      )
    } else if (node.kind === "script") {
      add(
        "V25",
        `script node '${node.id}' cannot join session '${value}' — only agent steps can run in a session`,
        { nodeId: node.id },
      )
    } else if (node.kind !== "agent" && KINDS.has(node.kind)) {
      add(
        "V25",
        `${node.kind} node '${node.id}' cannot join session '${value}' — flow cards ride along, they are never members`,
        { nodeId: node.id },
      )
    }
  }
}

/** V26: a session holds 2–4 steps; a lone member warns (it runs as its own session). */
export const checkSessionSizes = (
  input: { sessions: readonly SessionSpec[] },
  add: AddIssue,
): void => {
  for (const session of input.sessions) {
    if (session.members.length > MAX_SESSION_MEMBERS) {
      add(
        "V26",
        `session '${session.sid}' has ${session.members.length} steps — a session holds ${SESSION_MIN_MEMBERS} to ${MAX_SESSION_MEMBERS}`,
        { nodeId: session.members[0] ?? "" },
      )
    }
  }

  for (const session of input.sessions) {
    if (session.members.length >= SESSION_MIN_MEMBERS) {
      continue
    }

    add(
      "V26",
      `session '${session.sid}' has one step ('${session.members[0] ?? ""}') — it runs as its own session`,
      { nodeId: session.members[0] ?? "", level: "W" },
    )
  }
}

const modelOf = (input: SessionRuleInput): SessionModelInput => ({
  nodes: input.nodes,
  wires: input.wires,
  loops: input.loops,
  settings: input.settings,
})

/** V27: the members must be consecutive — wired together and convex. */
export const checkSessionConsecutive = (input: SessionRuleInput, add: AddIssue): void => {
  const model = modelOf(input)

  for (const session of input.sessions) {
    if (session.members.length < SESSION_MIN_MEMBERS) {
      continue
    }

    const issue = consecutiveIssue(model, session.members)

    if (issue === null) {
      continue
    }

    add(
      "V27",
      issue.kind === "disconnected"
        ? `session '${session.sid}' is not consecutive — '${issue.a}' and '${issue.b}' are not wired together inside it`
        : `session '${session.sid}' is not consecutive — '${issue.via}' runs between '${issue.a}' and '${issue.b}' but is outside the session`,
      { nodeId: session.members[0] ?? "" },
    )
  }
}

const reachableFrom = (input: {
  readonly members: readonly string[]
  readonly wires: readonly GraphWire[]
  readonly nodeById: ReadonlyMap<string, GraphNode>
}): Set<string> => {
  const reach = new Set(input.members)
  const todo = [...input.members]

  while (todo.length > 0) {
    const id = todo.pop() ?? ""

    for (const wire of input.wires) {
      if (wire.from.node !== id || !input.nodeById.has(wire.to.node) || reach.has(wire.to.node)) {
        continue
      }

      reach.add(wire.to.node)
      todo.push(wire.to.node)
    }
  }

  return reach
}

interface CrossingContext {
  readonly members: ReadonlySet<string>
  readonly inClosure: ReadonlySet<string>
  readonly reach: ReadonlySet<string>
  readonly nodeById: ReadonlyMap<string, GraphNode>
}

/** The outside step a loop wire runs between two members, or null when it is inside. */
const crossingSource = (context: CrossingContext, wire: GraphWire): GraphNode | null => {
  const source = context.nodeById.get(wire.from.node)

  if (source === undefined || !context.members.has(wire.to.node)) {
    return null
  }

  if (context.inClosure.has(source.id)) {
    return null
  }

  if (source.kind !== "agent" && source.kind !== "script") {
    return null
  }

  return context.reach.has(source.id) ? source : null
}

/** V28: a loop wire that runs an outside step between members makes the session wait. */
export const checkSessionLoopCrossing = (
  input: {
    readonly wires: readonly GraphWire[]
    readonly nodeById: ReadonlyMap<string, GraphNode>
    readonly sessions: readonly SessionSpec[]
  },
  add: AddIssue,
): void => {
  for (const session of input.sessions) {
    if (session.members.length < SESSION_MIN_MEMBERS) {
      continue
    }

    const context: CrossingContext = {
      members: new Set(session.members),
      inClosure: new Set(session.closure),
      reach: reachableFrom({
        members: session.members,
        wires: input.wires,
        nodeById: input.nodeById,
      }),
      nodeById: input.nodeById,
    }

    for (const wireId of session.crossingLoops) {
      const wire = input.wires.find(
        (candidate) =>
          candidate.id === wireId &&
          input.nodeById.has(candidate.from.node) &&
          input.nodeById.has(candidate.to.node),
      )

      const source = wire === undefined ? null : crossingSource(context, wire)

      if (wire === undefined || source === null) {
        continue
      }

      add(
        "V28",
        `loop wire '${wire.id}' runs '${source.id}' outside session '${session.sid}' — the session waits for it`,
        { nodeId: wire.to.node, level: "W" },
      )
    }
  }
}

const fansOut = (
  input: {
    readonly portsOf: (nodeId: string) => PortsResolution | undefined
    readonly wiredInputs: ReadonlySet<string>
    readonly nodeById: ReadonlyMap<string, GraphNode>
  },
  member: string,
): boolean => {
  const expands = (input.portsOf(member)?.inputs ?? []).some(
    (port) => port.expands === true && input.wiredInputs.has(`${member}.${port.id}`),
  )

  return expands || hasValidRoleReview(input.nodeById.get(member)?.config)
}

/** V29: ×N fan-out and role reviews of a member run outside the host session. */
export const checkSessionFansOut = (
  input: {
    readonly portsOf: (nodeId: string) => PortsResolution | undefined
    readonly wiredInputs: ReadonlySet<string>
    readonly nodeById: ReadonlyMap<string, GraphNode>
    readonly sessions: readonly SessionSpec[]
  },
  add: AddIssue,
): void => {
  for (const session of input.sessions) {
    if (session.members.length < SESSION_MIN_MEMBERS) {
      continue
    }

    for (const member of session.members) {
      if (!fansOut(input, member)) {
        continue
      }

      add(
        "V29",
        `node '${member}' fans out ×N in session '${session.sid}' — its tasks run outside the session; fix rounds run inside`,
        { nodeId: member, level: "W" },
      )
    }
  }
}

type RawSettings = Readonly<Record<string, unknown>>

const rawSettingsOf = (settings: RawSettings, sid: string): RawSettings | null => {
  const raw = Object.hasOwn(settings, sid) ? settings[sid] : undefined

  return isObject(raw) ? raw : null
}

const isSet = (raw: RawSettings, key: string): boolean =>
  raw[key] !== undefined && raw[key] !== null

const badMode = (raw: RawSettings): boolean =>
  isSet(raw, "mode") && !(typeof raw.mode === "string" && SESSION_MODES.includes(raw.mode))

const badLabel = (raw: RawSettings): boolean =>
  isSet(raw, "label") &&
  !(
    typeof raw.label === "string" &&
    raw.label.length > 0 &&
    raw.label.length <= SESSION_LABEL_MAX &&
    !hasControl(raw.label)
  )

const badText = (raw: RawSettings, key: string): boolean => {
  const value = raw[key]

  return (
    value !== undefined && value !== null && !(typeof value === "string" && value.trim() !== "")
  )
}

/** V30: the settings values, read RAW (defaults would hide a bad value). */
export const checkSessionSettings = (
  input: {
    readonly sessions: readonly SessionSpec[]
    readonly settings: Readonly<Record<string, unknown>>
  },
  add: AddIssue,
): void => {
  for (const session of input.sessions) {
    const raw = rawSettingsOf(input.settings, session.sid)

    if (raw === null) {
      continue
    }

    const at = { nodeId: session.members[0] ?? "" }

    if (badMode(raw)) {
      add(
        "V30",
        `session '${session.sid}' mode must be 'subagents' or 'shared' (got ${JSON.stringify(raw.mode)})`,
        at,
      )
    }

    if (badLabel(raw)) {
      add(
        "V30",
        `session '${session.sid}' label must be 1 to ${SESSION_LABEL_MAX} characters with no control characters`,
        at,
      )
    }

    for (const key of ["hostModel", "hostEffort"]) {
      if (badText(raw, key)) {
        add("V30", `session '${session.sid}' ${key} must be a non-empty string`, at)
      }
    }
  }
}
