import {
  SESSION_ID_RE,
  SESSION_MIN_MEMBERS,
  SESSION_MODES,
  type GraphNode,
  type GraphWire,
} from "@worca-next/contracts"
import {
  buildSessionGraph,
  closureFlows,
  type SessionClosure,
  type SessionGraph,
  type SessionGraphInput,
} from "./session-graph.ts"
import { isObject } from "./types.ts"

export type { SessionClosure } from "./session-graph.ts"

/** Baseline `SESSION_DEFAULT_LABEL`: a session without a settings label reads as this. */
const SESSION_DEFAULT_LABEL = "One session"

export interface SessionSettings {
  readonly label: string
  /** A `SESSION_MODES` value; an unknown value reads as the `subagents` default. */
  readonly mode: string
  readonly hostModel: string | null
  readonly hostEffort: string | null
}

/** One derived session: `template.sessions[sid]` applied over its agents. */
export interface SessionSpec extends SessionClosure {
  readonly sid: string
  readonly settings: SessionSettings
}

export type ConsecutiveIssue =
  | { readonly kind: "disconnected"; readonly a: string; readonly b: string }
  | {
      readonly kind: "between"
      readonly via: string
      readonly a: string
      readonly b: string
    }

export interface SessionModelInput extends SessionGraphInput {
  /** The RAW `template.sessions` map (defaults are filled per session). */
  readonly settings: Readonly<Record<string, unknown>>
}

/** Baseline minting contract: a node's session id lives in `config.session`. */
const sessionIdOf = (node: GraphNode): string | null =>
  typeof node.config?.session === "string" ? node.config.session : null

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null

const modeOf = (value: unknown): string =>
  typeof value === "string" && SESSION_MODES.includes(value) ? value : "subagents"

/** Baseline `settingsOf`: fill the defaults a template's sparse map omits. */
export const settingsOf = (raw: unknown): SessionSettings => {
  const settings = isObject(raw) ? raw : {}

  return {
    label: text(settings.label) ?? SESSION_DEFAULT_LABEL,
    mode: modeOf(settings.mode),
    hostModel: text(settings.hostModel),
    hostEffort: text(settings.hostEffort),
  }
}

/** The raw `template.sessions[sid]` object, or null when it is absent or not an
 *  object — the one lookup V17 and V30 read their values from. */
export const rawSessionSettings = (
  settings: Readonly<Record<string, unknown>>,
  sid: string,
): Readonly<Record<string, unknown>> | null => {
  const raw = Object.hasOwn(settings, sid) ? settings[sid] : undefined

  return isObject(raw) ? raw : null
}

const toSpec = (
  graph: SessionGraph,
  input: {
    readonly sid: string
    readonly memberIds: readonly string[]
    readonly settings: Readonly<Record<string, unknown>>
  },
): SessionSpec => ({
  ...closureOf(graph, input.memberIds),
  sid: input.sid,
  settings: settingsOf(rawSessionSettings(input.settings, input.sid)),
})

/** Baseline `sessionsOf`: one spec per well-formed sid at least one AGENT card
 *  names, ordered by its first member in step order. A malformed id, or one only
 *  non-agents carry, is V25's to report and forms no session. */
export const sessionsOf = (input: SessionModelInput): SessionSpec[] => {
  const bySid = new Map<string, string[]>()

  for (const node of input.nodes) {
    const sid = node.kind === "agent" ? sessionIdOf(node) : null

    if (sid === null || !SESSION_ID_RE.test(sid)) {
      continue
    }

    const ids = bySid.get(sid) ?? []

    ids.push(node.id)
    bySid.set(sid, ids)
  }

  if (bySid.size === 0) {
    return []
  }

  const graph = buildSessionGraph(input)

  return [...bySid]
    .map(([sid, ids]) => toSpec(graph, { sid, memberIds: ids, settings: input.settings }))
    .filter((spec) => spec.members.length > 0)
    .toSorted((a, b) => graph.byRank(a.members[0] ?? "", b.members[0] ?? ""))
}

const walkWithin = (
  graph: SessionGraph,
  start: string,
  inClosure: ReadonlySet<string>,
): Set<string> => {
  const reached = new Set<string>([start])
  const todo = [start]

  while (todo.length > 0) {
    const id = todo.pop() ?? ""

    for (const other of [...(graph.next.get(id) ?? []), ...(graph.prev.get(id) ?? [])]) {
      if (inClosure.has(other) && !reached.has(other)) {
        reached.add(other)
        todo.push(other)
      }
    }
  }

  return reached
}

const walkOutside = (input: {
  readonly graph: SessionGraph
  readonly starts: readonly string[]
  readonly inClosure: ReadonlySet<string>
  readonly direction: "next" | "prev"
  readonly hits?: Set<string>
}): Set<string> => {
  const step = input.direction === "next" ? input.graph.next : input.graph.prev
  const seen = new Set<string>()
  const stack = [...input.starts]

  while (stack.length > 0) {
    const id = stack.pop() ?? ""

    for (const other of step.get(id) ?? []) {
      if (input.inClosure.has(other)) {
        input.hits?.add(other)
        continue
      }

      if (!seen.has(other)) {
        seen.add(other)
        stack.push(other)
      }
    }
  }

  return seen
}

const betweenIssue = (
  graph: SessionGraph,
  closure: SessionClosure,
  inClosure: ReadonlySet<string>,
): ConsecutiveIssue | null => {
  const out = walkOutside({ graph, starts: closure.closure, inClosure, direction: "next" })
  const back = walkOutside({ graph, starts: closure.closure, inClosure, direction: "prev" })
  const via = [...out].filter((id) => back.has(id)).toSorted(graph.byRank)[0]

  if (via === undefined) {
    return null
  }

  const entered = new Set<string>()

  walkOutside({ graph, starts: [via], inClosure, direction: "next", hits: entered })

  const reaches = (start: string): boolean =>
    walkOutside({ graph, starts: [start], inClosure, direction: "next" }).has(via)

  const a = closure.closure.find((card) => reaches(card)) ?? closure.members[0] ?? ""
  const b = closure.closure.find((card) => entered.has(card)) ?? closure.members[0] ?? ""

  return { kind: "between", via, a, b }
}

/** Baseline `consecutiveIssue` over an already-built graph: connectivity first,
 *  then convexity — no path may leave the closure and come back through an
 *  outside card. */
export const consecutiveIssueIn = (
  graph: SessionGraph,
  members: readonly string[],
): ConsecutiveIssue | null => {
  const closure = closureOf(graph, members)

  if (closure.members.length < SESSION_MIN_MEMBERS) {
    return null
  }

  const inClosure = new Set(closure.closure)
  const reached = walkWithin(graph, closure.members[0] ?? "", inClosure)
  const apart = closure.members.find((member) => !reached.has(member))

  if (apart !== undefined) {
    return { kind: "disconnected", a: closure.members[0] ?? "", b: apart }
  }

  return betweenIssue(graph, closure, inClosure)
}

/** Baseline `consecutiveIssue` (builds the session graph once). */
export const consecutiveIssue = (
  input: SessionGraphInput,
  members: readonly string[],
): ConsecutiveIssue | null => consecutiveIssueIn(buildSessionGraph(input), members)

const sideOf = (
  inClosure: ReadonlySet<string>,
  wire: GraphWire,
): "both" | "entry" | "exit" | "outside" => {
  const fromIn = inClosure.has(wire.from.node)
  const toIn = inClosure.has(wire.to.node)

  if (fromIn && toIn) {
    return "both"
  }

  if (toIn) {
    return "entry"
  }

  return fromIn ? "exit" : "outside"
}

/** Baseline `specFor` without the sid: members, closure and the boundary wires. */
const closureOf = (graph: SessionGraph, memberIds: readonly string[]): SessionClosure => {
  const members = [...new Set(memberIds)].filter((id) => graph.byId.has(id)).toSorted(graph.byRank)
  const flows = closureFlows(graph, new Set(members))
  const inClosure = new Set([...members, ...flows])

  const spec = {
    members,
    closure: [...inClosure].toSorted(graph.byRank),
    flows,
    internalWires: [] as string[],
    entryWires: [] as string[],
    exitWires: [] as string[],
    crossingLoops: [] as string[],
  }

  for (const wire of graph.wires) {
    const side = sideOf(inClosure, wire)

    if (side === "both") {
      spec.internalWires.push(wire.id)
    } else if (side === "entry") {
      spec.entryWires.push(wire.id)
    } else if (side === "exit") {
      spec.exitWires.push(wire.id)
    }

    if (side !== "both" && side !== "outside" && graph.loopSet.has(wire.id)) {
      spec.crossingLoops.push(wire.id)
    }
  }

  return spec
}
