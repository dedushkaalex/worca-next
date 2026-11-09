/* eslint-disable max-classes-per-file -- the module owns the registry service and its typed load error */
import type { AgentMeta, GraphNode, Port, ScriptInputPort } from "@worca-next/contracts"
import {
  flowPorts,
  normalizeAgentMeta,
  normalizeScriptMeta,
  type PortsFn,
  type PortsResolution,
} from "@worca-next/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"

/** A registry-side agent: the normalized sidecar plus its prompt body. The
 *  prompt builder (T5.5c) consumes `body`; validation consumes `ports`. */
export interface RegistryAgent {
  readonly key: string
  readonly displayName: string
  readonly body: string | null
  readonly placeable: boolean
  readonly verdict: boolean
  readonly runnerType: string
  /** M2 preflight flags (T5.5a): these agent features are not executable yet. */
  readonly ask: boolean
  readonly expands: boolean
  readonly inputs: ReadonlyArray<Port>
  readonly outputs: ReadonlyArray<Port>
}

/** A registry-side script: normalized ScriptMeta ports (config-owned ports
 *  included) and the sidecar facts the V4/script rules read. */
export interface RegistryScript {
  readonly key: string
  readonly inputs: ReadonlyArray<Port>
  readonly outputs: ReadonlyArray<Port>
  readonly placeable: boolean
  readonly verdict: boolean
  readonly facts: Readonly<Record<string, unknown>>
}

/** A broken seed/loader entry: a typed failure naming the file, never a throw. */
export class AgentRegistryError extends Schema.TaggedError<
  AgentRegistryError,
  { readonly brand: unique symbol }
>()("AgentRegistryError", {
  path: Schema.String,
  message: Schema.String,
}) {}

const KEYED_KINDS: ReadonlySet<string> = new Set(["agent", "script"])

const inputPortOf = (port: AgentMeta["inputs"][number]): Port => ({
  id: port.id,
  type: port.type,
  required: port.required === true,
})

const outputPortOf = (port: AgentMeta["outputs"][number]): Port => ({
  id: port.id,
  type: port.type,
  ...(port.when === undefined ? {} : { when: port.when }),
})

const agentOf = (
  key: string,
  raw: unknown,
  body: string | null,
): Effect.Effect<RegistryAgent, AgentRegistryError> => {
  const normalized = normalizeAgentMeta(raw)
  const meta = normalized.meta

  if (meta === null || normalized.errors.length > 0) {
    return Effect.fail(
      new AgentRegistryError({
        path: key,
        message: `invalid agent sidecar: ${normalized.errors.join("; ") || "missing meta"}`,
      }),
    )
  }

  if (meta.key !== key) {
    return Effect.fail(
      new AgentRegistryError({
        path: key,
        message: `sidecar key '${meta.key}' does not match its file/seed key '${key}'`,
      }),
    )
  }

  return Effect.succeed({
    key,
    displayName: meta.displayName ?? key,
    body,
    placeable: meta.placeable !== false,
    verdict: meta.verdict !== undefined,
    runnerType: meta.runnerType,
    ask: meta.ask !== undefined,
    expands: [...meta.inputs, ...meta.outputs].some(
      (port) => "expands" in port && port.expands === true,
    ),
    inputs: meta.inputs.map(inputPortOf),
    outputs: meta.outputs.map(outputPortOf),
  })
}

const scriptInputPortOf = (port: ScriptInputPort): Port => ({
  id: port.id,
  type: port.type,
  ...(port.required === true ? { required: true } : {}),
  ...(port.loop === true ? { loop: true } : {}),
  ...(port.synthetic === true ? { synthetic: true } : {}),
})

const scriptOf = (key: string, raw: unknown): Effect.Effect<RegistryScript, AgentRegistryError> => {
  const normalized = normalizeScriptMeta(raw)
  const meta = normalized.meta

  if (meta === null || normalized.errors.length > 0) {
    return Effect.fail(
      new AgentRegistryError({
        path: key,
        message: `invalid script sidecar: ${normalized.errors.join("; ") || "missing meta"}`,
      }),
    )
  }

  if (meta.key !== key) {
    return Effect.fail(
      new AgentRegistryError({
        path: key,
        message: `sidecar key '${meta.key}' does not match its file/seed key '${key}'`,
      }),
    )
  }

  const declared = meta.ports === "config" ? meta.defaultPorts : meta
  const inputs = (declared?.inputs ?? []).map((port) => scriptInputPortOf(port))

  const outputs = (declared?.outputs ?? []).map((port) =>
    "when" in port && port.when !== undefined
      ? { id: port.id, type: port.type, when: port.when }
      : { id: port.id, type: port.type },
  )

  return Effect.succeed({
    key,
    inputs,
    outputs,
    placeable: meta.placeable !== false,
    verdict: meta.verdict !== undefined,
    facts: {
      placeable: meta.placeable !== false,
      verdict: meta.verdict !== undefined,
      params: meta.params,
      ports: meta.ports,
    },
  })
}

/** One node's resolution from the registry: flow cards from the domain-owned
 *  table, keyed nodes from their sidecars, and an unknown key/missing sidecar
 *  as `{known:false, ported:false}` so V4/V5 report it instead of silently
 *  passing. */
export const portsFnForNodes = (
  agents: ReadonlyMap<string, RegistryAgent>,
  scripts: ReadonlyMap<string, RegistryScript>,
  nodes: ReadonlyArray<GraphNode>,
): PortsFn => {
  const nodesById = new Map(nodes.map((node) => [node.id, node] as const))

  return (nodeId: string): PortsResolution | null => {
    const node = nodesById.get(nodeId)

    if (node === undefined) {
      return null
    }

    const flow = flowPorts(node)

    if (flow !== undefined) {
      return flow
    }

    if (!KEYED_KINDS.has(node.kind) || typeof node.key !== "string" || node.key === "") {
      return { known: false, ported: false, inputs: [], outputs: [] }
    }

    if (node.kind === "agent") {
      const agent = agents.get(node.key)

      return agent === undefined
        ? { known: false, ported: false, inputs: [], outputs: [] }
        : {
            known: true,
            ported: true,
            inputs: agent.inputs,
            outputs: agent.outputs,
            meta: { placeable: agent.placeable, verdict: agent.verdict },
          }
    }

    const script = scripts.get(node.key)

    return script === undefined
      ? { known: false, ported: false, inputs: [], outputs: [] }
      : {
          known: true,
          ported: true,
          inputs: script.inputs,
          outputs: script.outputs,
          meta: script.facts,
        }
  }
}

export interface AgentRegistrySeed {
  readonly agents?: ReadonlyArray<{
    readonly key: string
    readonly meta: unknown
    readonly body?: string | null
  }>
  readonly scripts?: ReadonlyArray<{ readonly key: string; readonly meta: unknown }>
}

const seedOf = (
  seed: AgentRegistrySeed,
): Effect.Effect<
  {
    readonly agents: ReadonlyMap<string, RegistryAgent>
    readonly scripts: ReadonlyMap<string, RegistryScript>
  },
  AgentRegistryError
> =>
  Effect.gen(function* () {
    const agents = new Map<string, RegistryAgent>()
    const scripts = new Map<string, RegistryScript>()

    for (const entry of seed.agents ?? []) {
      if (agents.has(entry.key)) {
        return yield* new AgentRegistryError({ path: entry.key, message: "duplicate agent key" })
      }

      agents.set(entry.key, yield* agentOf(entry.key, entry.meta, entry.body ?? null))
    }

    for (const entry of seed.scripts ?? []) {
      if (scripts.has(entry.key)) {
        return yield* new AgentRegistryError({ path: entry.key, message: "duplicate script key" })
      }

      scripts.set(entry.key, yield* scriptOf(entry.key, entry.meta))
    }

    return { agents, scripts }
  })

/** v0 registry: seed/config-backed (see docs/domain/agent-registry.md). The
 *  `portsFnFor` seam is what the workflow validator receives; a service is an
 *  Effect value so the FS loader can be swapped for the memory seed in tests. */
export class AgentRegistry extends Context.Service<
  AgentRegistry,
  {
    readonly listAgents: Effect.Effect<ReadonlyArray<RegistryAgent>>
    readonly findAgent: (key: string) => Effect.Effect<Option.Option<RegistryAgent>>
    readonly listScripts: Effect.Effect<ReadonlyArray<RegistryScript>>
    readonly findScript: (key: string) => Effect.Effect<Option.Option<RegistryScript>>
    readonly portsFnFor: (nodes: ReadonlyArray<GraphNode>) => PortsFn
  }
>()("worca-next/execution/AgentRegistry") {
  /** Seed-backed implementation (tests + code seeds). Broken/duplicate seeds die
   *  at layer construction; callers that want typed errors use `fromSeed`. */
  static readonly layerMemory = (seed: AgentRegistrySeed = {}) =>
    Layer.effect(AgentRegistry, fromSeed(seed).pipe(Effect.orDie))
}

/** Build the service from a seed, reporting broken/duplicate entries as typed
 *  errors (the loader and tests share this path). */
export const fromSeed = (
  seed: AgentRegistrySeed,
): Effect.Effect<AgentRegistry["Service"], AgentRegistryError> =>
  Effect.map(seedOf(seed), ({ agents, scripts }) => ({
    listAgents: Effect.succeed([...agents.values()]),
    findAgent: (key: string) => Effect.succeed(Option.fromUndefinedOr(agents.get(key))),
    listScripts: Effect.succeed([...scripts.values()]),
    findScript: (key: string) => Effect.succeed(Option.fromUndefinedOr(scripts.get(key))),
    portsFnFor: (nodes: ReadonlyArray<GraphNode>) => portsFnForNodes(agents, scripts, nodes),
  }))
