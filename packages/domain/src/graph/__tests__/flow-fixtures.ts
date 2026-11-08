import type { GraphNode, GraphWire, Port, PortType } from "@worca-next/contracts"
import { checkFlowArity, checkVerdictWiring } from "../flow-rules.ts"
import { liveWiresOf } from "../loops.ts"
import type { AddIssue } from "../rules.ts"
import { DEFAULT_LIMITS } from "../types.ts"
import type { Issue, PortsResolution } from "../types.ts"

export const node = (
  id: string,
  kind: GraphNode["kind"],
  config?: Readonly<Record<string, unknown>>,
): GraphNode => ({
  id,
  kind,
  x: 0,
  y: 0,
  ...(config === undefined ? {} : { config }),
})

export const wire = (input: {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly fromPort?: string
  readonly toPort?: string
  readonly config?: Readonly<Record<string, unknown>>
}): GraphWire => ({
  id: input.id,
  from: { node: input.from, port: input.fromPort ?? "out" },
  to: { node: input.to, port: input.toPort ?? "in1" },
  ...(input.config === undefined ? {} : { config: input.config }),
})

export const gate = (
  kind: "and" | "or" | "combine",
  arity: number,
  options: { readonly when?: Port["when"]; readonly verdict?: boolean } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: Array.from({ length: arity }, (_, index) => ({
    id: `in${index + 1}`,
    type: "md" as const,
    required: true,
  })),
  outputs: [
    {
      id: "out",
      type: kind === "and" ? "void" : kind === "combine" ? "md" : "any",
      when: options.when ?? "always",
    },
  ],
  meta: { verdict: options.verdict ?? false },
})

export const source = (
  type: PortType,
  options: { readonly when?: Port["when"]; readonly verdict?: boolean } = {},
): PortsResolution => ({
  known: true,
  ported: true,
  inputs: [],
  outputs: [{ id: "out", type, when: options.when ?? "always" }],
  meta: { verdict: options.verdict ?? false },
})

export const unported = (): PortsResolution => ({
  known: false,
  ported: false,
  inputs: [{ id: "in1", type: "md", required: true }],
  outputs: [{ id: "out", type: "md", when: "blocking" }],
})

/** Ported resolution without `meta` — a producer may omit it; only `ported` gates us. */
export const portedNoMeta = (when: Port["when"] = "always"): PortsResolution => {
  const { known, ported, inputs, outputs } = gate("or", 2, { when })

  return { known, ported, inputs, outputs }
}

/** Mutates a typed fixture into the malformed registry state a bad sidecar could produce. */
export const malformedWhen = (): PortsResolution => {
  const ports = source("md")
  const out = ports.outputs[0]

  if (out !== undefined) {
    Object.assign(out, { when: "sometimes" })
  }

  return ports
}

export const lookup = (entries: Readonly<Record<string, PortsResolution>>) => (id: string) =>
  entries[id]
export const wired = (...keys: string[]): ReadonlySet<string> => new Set(keys)
export const gateKeys = (id: string, arity: number): string[] =>
  Array.from({ length: arity }, (_, index) => `${id}.in${index + 1}`)

export const collect = (run: (add: AddIssue) => void): Issue[] => {
  const issues: Issue[] = []

  run((code, message, extra = {}) => {
    issues.push({ code, message, ...extra })
  })

  return issues
}

export const messages = (issues: Issue[]): string[] => issues.map((issue) => issue.message)
export const codes = (issues: Issue[]): string[] => issues.map((issue) => issue.code)

export const arityIssues = (input: {
  readonly nodes: readonly GraphNode[]
  readonly entries: Readonly<Record<string, PortsResolution>>
  readonly wiredKeys?: ReadonlySet<string>
  readonly wires?: readonly GraphWire[]
  /** Defaults to the declared-port liveness of `nodes`/`wires`/`entries`, so a
   *  fixture without an explicit list still exercises the V12 narrowing. */
  readonly liveWires?: readonly GraphWire[]
}): Issue[] =>
  collect((add) => {
    const portsOf = lookup(input.entries)
    const wires = input.wires ?? []
    const nodeById = new Map(input.nodes.map((item) => [item.id, item] as const))

    checkFlowArity(
      {
        nodes: input.nodes,
        portsOf,
        wiredInputs: input.wiredKeys ?? new Set<string>(),
        liveWires: input.liveWires ?? liveWiresOf(nodeById, wires, portsOf),
        wires,
        limits: DEFAULT_LIMITS,
      },
      add,
    )
  })

export const verdictIssues = (input: {
  readonly nodes?: readonly GraphNode[]
  readonly entries?: Readonly<Record<string, PortsResolution>>
  readonly wires?: readonly GraphWire[]
  readonly loopWireIds?: ReadonlySet<string>
}): Issue[] =>
  collect((add) => {
    checkVerdictWiring(
      {
        nodes: input.nodes ?? [],
        portsOf: lookup(input.entries ?? {}),
        wires: input.wires ?? [],
        loopWireIds: input.loopWireIds ?? new Set<string>(),
      },
      add,
    )
  })
