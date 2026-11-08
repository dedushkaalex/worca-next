import { KEYED_KINDS, pythonMissingSentence, type GraphNode } from "@worca-next/contracts"
import { isObject, type AddIssue, type PortsResolution } from "./types.ts"

/** V4: a keyed node's sidecar resolution — unknown key, unported sidecar
 *  (script `configPorts*` branches included), `placeable: false`, and the
 *  python `runtimeMissing` gate (baseline validate.mjs V4, issue #6 note). */

const KEYED = new Set<string>(KEYED_KINDS)

const metaOfPorts = (ports: PortsResolution): Readonly<Record<string, unknown>> =>
  isObject(ports.meta) ? ports.meta : {}

/** Baseline truthiness for a registry meta flag (they are booleans when present). */
const truthy: (value: unknown) => boolean = Boolean

/** V4 for one keyed node whose sidecar ports were resolved. */
const checkResolvedNode = (input: {
  readonly node: GraphNode
  readonly key: string
  readonly ports: PortsResolution
  readonly allowUnplaceable: boolean
  readonly add: AddIssue
}): void => {
  const { node, key, ports, allowUnplaceable, add } = input

  if (!ports.known) {
    add("V4", `unknown ${node.kind} "${key}" — no such key in the registry`, { nodeId: node.id })

    return
  }

  const meta = metaOfPorts(ports)

  if (!ports.ported) {
    checkUnportedPorts({ nodeId: node.id, key, meta, add })

    return
  }

  if (meta.placeable === false && !allowUnplaceable) {
    add("V4", `${node.kind} "${key}" declares placeable: false and cannot be a graph node`, {
      nodeId: node.id,
    })

    return
  }

  if (meta.runtime === "python" && truthy(meta.runtimeMissing)) {
    add("V4", pythonMissingSentence(key), { nodeId: node.id })
  }
}

/** A keyed node whose sidecar resolved to no v2 ports: script cards carry their
 *  ports per card (D14) and a broken config names itself; anything else is the
 *  plain sidecar-migration sentence (baseline hardcodes "agent" for both kinds). */
const checkUnportedPorts = (input: {
  readonly nodeId: string
  readonly key: string
  readonly meta: Readonly<Record<string, unknown>>
  readonly add: AddIssue
}): void => {
  const { nodeId, key, meta, add } = input

  if (truthy(meta.configPortsMissing)) {
    add("V4", `script "${key}" takes its ports per card — add them in the inspector`, {
      nodeId,
      incomplete: true,
    })

    return
  }

  if (truthy(meta.configPortsInvalid)) {
    add("V4", `script "${key}" has invalid ports in its config — fix them in the inspector`, {
      nodeId,
    })

    return
  }

  add("V4", `agent "${key}" has no v2 ports — port its sidecar to metaVersion 2`, { nodeId })
}

/** V4 over every keyed node with a resolvable key and a resolved ports entry. */
export const checkResolved = (
  input: {
    nodes: readonly GraphNode[]
    portsOf: (nodeId: string) => PortsResolution | undefined
    allowUnplaceable: boolean
  },
  add: AddIssue,
): void => {
  const { nodes, portsOf, allowUnplaceable } = input

  for (const node of nodes) {
    if (!KEYED.has(node.kind) || typeof node.key !== "string" || node.key === "") {
      continue
    }

    const ports = portsOf(node.id)

    if (ports !== undefined) {
      checkResolvedNode({ node, key: node.key, ports, allowUnplaceable, add })
    }
  }
}
