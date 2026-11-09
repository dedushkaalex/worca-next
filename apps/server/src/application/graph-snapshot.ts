import { createHash } from "node:crypto"
import { encodeWorkflowTemplate, type GraphIssue, type GraphTemplate } from "@worca-next/contracts"
import type { RegistryAgent } from "@worca-next/execution"

/** The frozen-plan artifact of a workflow run: the canonical `GraphTemplate`
 *  JSON and its sha256. Both are computed once at create; later workflow edits
 *  cannot change either (the snapshot is immutable, `graph_snapshot_hash`
 *  identifies it). */
export interface FrozenGraph {
  readonly snapshot: unknown
  readonly hash: string
}

export const freezeGraph = (graph: GraphTemplate): FrozenGraph => {
  const snapshot = encodeWorkflowTemplate(graph)
  const hash = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex")

  return { snapshot, hash }
}

const unsupported = (message: string, nodeId?: string): GraphIssue => ({
  code: "UNSUPPORTED_FEATURE",
  message,
  ...(nodeId === undefined ? {} : { nodeId }),
})

const templateIssues = (graph: GraphTemplate): ReadonlyArray<GraphIssue> =>
  graph.sessions !== undefined && Object.keys(graph.sessions).length > 0
    ? [unsupported("template sessions are not executable in M2.0")]
    : []

const nodeIssues = (
  node: GraphTemplate["nodes"][number],
  byKey: ReadonlyMap<string, RegistryAgent>,
): ReadonlyArray<GraphIssue> => {
  const issues: GraphIssue[] = []

  if (node.kind === "script") {
    issues.push(unsupported("script nodes are not executable in M2.0", node.id))
  }

  if (node.config?.roleReview !== undefined) {
    issues.push(unsupported("roleReview is not executable in M2.0", node.id))
  }

  if (node.kind === "agent" && typeof node.key === "string") {
    const agent = byKey.get(node.key)

    if (agent?.ask === true) {
      issues.push(unsupported("ask forms are not executable in M2.0", node.id))
    }

    if (agent?.expands === true) {
      issues.push(unsupported("expands ports are not executable in M2.0", node.id))
    }
  }

  return issues
}

/** M2.0 preflight: graph features the executor cannot run yet (spec §5.1 step
 *  3). Returns structured `UNSUPPORTED_FEATURE` issues in the same 422 shape as
 *  the graph validator; an empty list means the graph is M2.0-executable. */
export const m2UnsupportedIssues = (
  graph: GraphTemplate,
  agents: ReadonlyArray<RegistryAgent>,
): ReadonlyArray<GraphIssue> => {
  const byKey = new Map(agents.map((agent) => [agent.key, agent] as const))

  return [...templateIssues(graph), ...graph.nodes.flatMap((node) => nodeIssues(node, byKey))]
}
