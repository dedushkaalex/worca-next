import type { GraphNode, Port } from "@worca-next/contracts"

import type { RegistryAgent } from "../agent-registry.ts"

export interface PromptInput {
  readonly run: { readonly id: string; readonly prompt: string }
  readonly node: GraphNode
  readonly agent: RegistryAgent
  readonly nodeExecutionId: string
  readonly workflowLabel: string
  readonly runStoreRoot: string
  /** Delivered upstream inputs: the port and the absolute artifact path. */
  readonly upstream: ReadonlyArray<{
    readonly port: Port
    readonly path: string
    readonly digest?: string
  }>
  /** Declared output ports with their absolute write paths (void = no path). */
  readonly outputs: ReadonlyArray<{ readonly port: Port; readonly path?: string }>
}

const lines = (items: ReadonlyArray<string>): string => items.join("\n")

const portLine = (port: Port, suffix: string): string => `- **${port.id}** (${port.type})${suffix}`

const upstreamSection = (upstream: PromptInput["upstream"]): string => {
  if (upstream.length === 0) {
    return "## Upstream input\n- (none — this is the first node)"
  }

  const input = upstream.map((entry) => portLine(entry.port, ` -> ${entry.path}`))

  const digest = upstream
    .filter((entry) => entry.digest !== undefined)
    .map((entry) => `- ${entry.port.id}: sha256 ${entry.digest}`)

  return digest.length === 0
    ? `## Upstream input\n${lines(input)}`
    : `## Upstream input\n${lines(input)}\n\n## Upstream digest\n${lines(digest)}`
}

const portsSection = (outputs: PromptInput["outputs"]): string => {
  const write = outputs.map((entry) =>
    entry.path === undefined
      ? `- **${entry.port.id}** (${entry.port.type}) -> void (no file)`
      : `- Write **${entry.port.id}** (${entry.port.type}) to: ${entry.path}`,
  )

  return `## Ports (this run)\n### Outputs\n${lines(write)}`
}

const OUTCOME = `## Outcome
Finish by emitting exactly one fenced JSON block anywhere in your final message:
\`\`\`json
{"outcome":"success","summary":"one-sentence summary of what you did"}
\`\`\`
The executor routes outgoing edges by \`outcome\`; the block is mandatory.`

/** The exact M2.0 per-node prompt (spec §7). No secrets/env, absolute paths,
 *  `## Original request` always present (D-M2-5 frozen); the Loop section is
 *  omitted in the acyclic executor (T5.5d adds it). */
export const buildNodePrompt = (input: PromptInput): string => {
  const body = input.agent.body ?? "(no agent body in the registry)"
  const upstream = upstreamSection(input.upstream)

  return `# Workflow node: ${input.agent.displayName} (${input.node.id})

## Workflow context
- workflow: ${input.workflowLabel}
- run: ${input.run.id}
- node: ${input.node.id} (agent ${input.agent.key}, ${input.agent.runnerType})
- node execution: ${input.nodeExecutionId}
- run-store: ${input.runStoreRoot}

## Original request
${input.run.prompt}

## What to do
${body}

${upstream}

${portsSection(input.outputs)}

${OUTCOME}
`
}
