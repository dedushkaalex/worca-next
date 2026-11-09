import { assert, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path } from "effect"
import { AgentRegistry, AgentRegistryError } from "../agent-registry.ts"
import { agentRegistryLayer } from "../agent-registry-fs.ts"

const AGENT_META = {
  metaVersion: 2,
  key: "planner",
  runnerType: "producer",
  inputs: [],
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

interface FakeTree {
  readonly dirs: Readonly<Record<string, ReadonlyArray<string>>>
  readonly files: Readonly<Record<string, string>>
}

const fakeFs = (tree: FakeTree) =>
  FileSystem.layerNoop({
    readDirectory: (dir) => Effect.succeed([...(tree.dirs[dir] ?? [])]),
    exists: (file) => Effect.succeed(file in tree.files || file in tree.dirs),
    readFileString: (file) => {
      const content = tree.files[file]

      return content === undefined
        ? Effect.die(new Error(`missing fake file ${file}`))
        : Effect.succeed(content)
    },
  })

const env = (dir?: string): (() => void) => {
  const previous = process.env["WORCA_AGENTS_DIR"]

  if (dir === undefined) {
    delete process.env["WORCA_AGENTS_DIR"]
  } else {
    process.env["WORCA_AGENTS_DIR"] = dir
  }

  return () => {
    if (previous === undefined) {
      delete process.env["WORCA_AGENTS_DIR"]
    } else {
      process.env["WORCA_AGENTS_DIR"] = previous
    }
  }
}

const listAll = Effect.gen(function* () {
  const registry = yield* AgentRegistry
  const agents = yield* registry.listAgents
  const scripts = yield* registry.listScripts

  return { agents, scripts }
})

const loaderFor = (tree: FakeTree) => {
  const deps = Layer.mergeAll(fakeFs(tree), Path.layer)

  return agentRegistryLayer.pipe(Layer.provide(deps))
}

const withLoader = (tree: FakeTree) =>
  listAll.pipe(
    // eslint-disable-next-line effecttsgo/strict-effect-provide -- test entry point
    Effect.provide(loaderFor(tree)),
  )

it.effect("unset WORCA_AGENTS_DIR builds an empty registry", () => {
  const restore = env()

  return withLoader({ dirs: {}, files: {} }).pipe(
    Effect.tap((loaded) =>
      Effect.sync(() => {
        assert.deepStrictEqual(loaded.agents, [])
        assert.deepStrictEqual(loaded.scripts, [])
      }),
    ),
    Effect.ensuring(Effect.sync(restore)),
  )
})

it.effect(
  "loads *.meta.json agents + .md bodies and scripts/*.meta.json, ignoring other files",
  () => {
    const restore = env("/agents")
    const tree: FakeTree = {
      dirs: {
        "/agents": ["planner.meta.json", "notes.txt"],
        "/agents/scripts": ["report.meta.json"],
      },
      files: {
        "/agents/planner.meta.json": JSON.stringify(AGENT_META),
        "/agents/planner.md": "# Planner",
        "/agents/scripts/report.meta.json": JSON.stringify(SCRIPT_META),
      },
    }

    return withLoader(tree).pipe(
      Effect.tap((loaded) =>
        Effect.sync(() => {
          assert.strictEqual(loaded.agents.length, 1)
          assert.strictEqual(loaded.agents[0]?.key, "planner")
          assert.strictEqual(loaded.agents[0]?.body, "# Planner")
          assert.strictEqual(loaded.scripts.length, 1)
          assert.strictEqual(loaded.scripts[0]?.key, "report")
        }),
      ),
      Effect.ensuring(Effect.sync(restore)),
    )
  },
)

it.effect("a broken sidecar is a typed AgentRegistryError naming the file", () => {
  const restore = env("/agents")
  const tree: FakeTree = {
    dirs: { "/agents": ["bad.meta.json"] },
    files: { "/agents/bad.meta.json": "{not json" },
  }

  return Effect.flip(withLoader(tree)).pipe(
    Effect.tap((error) =>
      Effect.sync(() => {
        assert.isTrue(error instanceof Error)
        assert.isTrue(JSON.stringify(error).includes("bad.meta.json"))
      }),
    ),
    Effect.ensuring(Effect.sync(restore)),
  )
})

it.effect("a sidecar whose key does not match its filename is rejected", () => {
  const restore = env("/agents")
  const tree: FakeTree = {
    dirs: { "/agents": ["evil.meta.json"] },
    files: {
      "/agents/evil.meta.json": JSON.stringify({ ...AGENT_META, key: "other" }),
    },
  }

  return Effect.flip(withLoader(tree)).pipe(
    Effect.tap((error) =>
      Effect.sync(() => {
        assert.isTrue(error instanceof AgentRegistryError)
        assert.include(JSON.stringify(error), "does not match")
      }),
    ),
    Effect.ensuring(Effect.sync(restore)),
  )
})
