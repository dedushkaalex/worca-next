import { assert, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import type { GraphNode, GraphTemplate } from "@worca-next/contracts"
import { validateGraph, type PortsFn } from "@worca-next/domain"
import { AgentRegistryError, fromSeed, type AgentRegistrySeed } from "../agent-registry.ts"

const AGENT_META = {
  metaVersion: 2,
  key: "planner",
  displayName: "Planner",
  runnerType: "producer",
  inputs: [{ id: "task", type: "md", required: true }],
  outputs: [{ id: "plan", type: "md", filename: "{base}-plan.md" }],
}

const SCRIPT_META = {
  metaVersion: 2,
  key: "report",
  runtime: "node",
  file: "run.mjs",
  inputs: [],
  outputs: [],
}

const AGENT_SEED: AgentRegistrySeed = {
  agents: [{ key: "planner", meta: AGENT_META, body: "# Planner" }],
}

const task: GraphNode = { id: "n_task", kind: "task", x: 0, y: 0 }
const end: GraphNode = { id: "n_end", kind: "end", x: 10, y: 0 }
const planner: GraphNode = { id: "n_agent", kind: "agent", key: "planner", x: 5, y: 0 }
const ghost: GraphNode = { id: "n_agent", kind: "agent", key: "ghost", x: 5, y: 0 }
const andNode: GraphNode = { id: "n_and", kind: "and", config: { arity: 2 }, x: 5, y: 0 }

interface WireInput {
  readonly id: string
  readonly from: readonly [node: string, port: string]
  readonly to: readonly [node: string, port: string]
}

const wire = (input: WireInput) => ({
  id: input.id,
  from: { node: input.from[0], port: input.from[1] },
  to: { node: input.to[0], port: input.to[1] },
})

const TRUNK: GraphTemplate = {
  version: 2,
  nodes: [task, planner, end],
  wires: [
    wire({ id: "w1", from: ["n_task", "task"], to: ["n_agent", "task"] }),
    wire({ id: "w2", from: ["n_agent", "plan"], to: ["n_end", "result"] }),
  ],
}

const validateWith = (graph: unknown, registryPortsFn: PortsFn) =>
  validateGraph(graph, registryPortsFn)

it.effect("fromSeed normalizes agents/scripts and exposes lookup", () =>
  Effect.gen(function* () {
    const registry = yield* fromSeed({
      ...AGENT_SEED,
      scripts: [{ key: "report", meta: SCRIPT_META }],
    })

    const agents = yield* registry.listAgents
    const agent = yield* registry.findAgent("planner")

    assert.strictEqual(agents[0]?.displayName, "Planner")
    assert.isTrue(Option.isSome(agent))
    assert.isTrue(Option.isNone(yield* registry.findAgent("missing")))
    assert.strictEqual((yield* registry.listScripts)[0]?.key, "report")
  }),
)

it.effect("fromSeed rejects duplicate keys and invalid sidecars with a typed error", () =>
  Effect.gen(function* () {
    const duplicate = yield* Effect.flip(
      fromSeed({
        agents: [
          { key: "planner", meta: AGENT_META },
          { key: "planner", meta: AGENT_META },
        ],
      }),
    )
    const mismatch = yield* Effect.flip(
      fromSeed({ agents: [{ key: "planner", meta: { metaVersion: 2, key: "other" } }] }),
    )

    assert.isTrue(duplicate instanceof AgentRegistryError)
    assert.isTrue(mismatch instanceof AgentRegistryError)
  }),
)

it.effect("ports resolve flow cards, agent ports, script ports and unknown keys", () =>
  Effect.gen(function* () {
    const registry = yield* fromSeed({
      ...AGENT_SEED,
      scripts: [{ key: "report", meta: SCRIPT_META }],
    })
    const fn = registry.portsFnFor([task, planner, end, andNode])

    assert.deepStrictEqual(fn("n_task")?.outputs, [{ id: "task", type: "md" }])
    assert.deepStrictEqual(fn("n_agent")?.inputs, [{ id: "task", type: "md", required: true }])
    assert.deepStrictEqual(fn("n_agent")?.outputs, [{ id: "plan", type: "md", when: "always" }])
    assert.strictEqual(fn("n_and")?.inputs.length, 2)

    const ghostFn = registry.portsFnFor([ghost])

    assert.deepStrictEqual(ghostFn("n_agent"), {
      known: false,
      ported: false,
      inputs: [],
      outputs: [],
    })

    const scriptFn = registry.portsFnFor([{ id: "n_s", kind: "script", key: "report", x: 0, y: 0 }])

    assert.isTrue(scriptFn("n_s")?.known === true)
    assert.isTrue(scriptFn("n_s")?.ported === true)
    assert.deepStrictEqual(scriptFn("n_s")?.inputs, [])
    assert.deepStrictEqual(scriptFn("n_s")?.outputs, [])
  }),
)

it.effect("validateGraph with registry ports passes the trunk and reports V4/V5/V12", () =>
  Effect.gen(function* () {
    const registry = yield* fromSeed(AGENT_SEED)
    const trunk = validateWith(TRUNK, registry.portsFnFor(TRUNK.nodes))

    assert.isTrue(trunk.ok)

    const ghostGraph: GraphTemplate = { ...TRUNK, nodes: [task, ghost, end] }
    const ghostResult = validateWith(ghostGraph, registry.portsFnFor(ghostGraph.nodes))

    assert.isTrue(ghostResult.errors.some((issue) => issue.code === "V4"))

    const badPort: GraphTemplate = {
      ...TRUNK,
      wires: [
        wire({ id: "w1", from: ["n_task", "task"], to: ["n_agent", "task"] }),
        wire({ id: "w2", from: ["n_agent", "nope"], to: ["n_end", "result"] }),
      ],
    }
    const badPortResult = validateWith(badPort, registry.portsFnFor(badPort.nodes))

    assert.isTrue(badPortResult.errors.some((issue) => issue.code === "V5"))

    const unwiredGate: GraphTemplate = {
      version: 2,
      nodes: [task, andNode, end],
      wires: [wire({ id: "w1", from: ["n_task", "task"], to: ["n_and", "in1"] })],
    }
    const gateResult = validateWith(unwiredGate, registry.portsFnFor(unwiredGate.nodes))

    assert.isTrue(gateResult.errors.some((issue) => issue.code === "V12"))
  }),
)
