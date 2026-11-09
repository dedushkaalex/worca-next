import { Effect, FileSystem, Layer, Path } from "effect"
import {
  AgentRegistry,
  AgentRegistryError,
  fromSeed,
  type AgentRegistrySeed,
} from "./agent-registry.ts"

const readJson = (
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<unknown, AgentRegistryError> =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileString(file)
      .pipe(
        Effect.mapError(
          (cause) =>
            new AgentRegistryError({ path: file, message: `cannot read: ${String(cause)}` }),
        ),
      )

    return yield* Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: (cause) =>
        new AgentRegistryError({ path: file, message: `not valid JSON: ${String(cause)}` }),
    })
  })

const readBody = (
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<string | null, AgentRegistryError> =>
  Effect.gen(function* () {
    const exists = yield* fs
      .exists(file)
      .pipe(
        Effect.mapError(
          (cause) =>
            new AgentRegistryError({ path: file, message: `cannot stat: ${String(cause)}` }),
        ),
      )

    if (!exists) {
      return null
    }

    return yield* fs
      .readFileString(file)
      .pipe(
        Effect.mapError(
          (cause) =>
            new AgentRegistryError({ path: file, message: `cannot read: ${String(cause)}` }),
        ),
      )
  })

const listMeta = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
): Effect.Effect<
  ReadonlyArray<{ readonly key: string; readonly raw: unknown }>,
  AgentRegistryError
> =>
  Effect.gen(function* () {
    const names = yield* fs
      .readDirectory(directory)
      .pipe(
        Effect.mapError(
          (cause) =>
            new AgentRegistryError({ path: directory, message: `cannot list: ${String(cause)}` }),
        ),
      )

    const entries: { key: string; raw: unknown }[] = []

    for (const name of names.filter((entry) => entry.endsWith(".meta.json")).toSorted()) {
      const key = name.slice(0, -".meta.json".length)

      entries.push({ key, raw: yield* readJson(fs, path.join(directory, name)) })
    }

    return entries
  })

const loadSeed = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
): Effect.Effect<AgentRegistrySeed, AgentRegistryError> =>
  Effect.gen(function* () {
    const agents: Array<{
      readonly key: string
      readonly meta: unknown
      readonly body: string | null
    }> = []

    for (const entry of yield* listMeta(fs, path, dir)) {
      agents.push({
        key: entry.key,
        meta: entry.raw,
        body: yield* readBody(fs, path.join(dir, `${entry.key}.md`)),
      })
    }

    const scriptsDir = path.join(dir, "scripts")
    const scripts: Array<{ readonly key: string; readonly meta: unknown }> = []

    const hasScripts = yield* fs.exists(scriptsDir).pipe(
      Effect.mapError(
        (cause) =>
          new AgentRegistryError({
            path: scriptsDir,
            message: `cannot stat: ${String(cause)}`,
          }),
      ),
    )

    if (hasScripts) {
      for (const entry of yield* listMeta(fs, path, scriptsDir)) {
        scripts.push({ key: entry.key, meta: entry.raw })
      }
    }

    return { agents, scripts }
  })

/** The filesystem loader for the v0 registry: `WORCA_AGENTS_DIR/*.meta.json`
 *  (+ `<key>.md` prompt bodies) and `WORCA_AGENTS_DIR/scripts/*.meta.json`.
 *  Unset/empty → an empty registry (every keyed node then fails V4 with a
 *  structured issue). Broken sidecars are typed `AgentRegistryError`s naming
 *  the file for I/O/JSON faults; sidecar-normalization faults name the key
 *  (the normalize error sentences), never a throw. */
export const agentRegistryLayer = Layer.effect(
  AgentRegistry,
  Effect.gen(function* () {
    const dir = process.env["WORCA_AGENTS_DIR"]

    if (dir === undefined || dir === "") {
      return yield* fromSeed({})
    }

    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    return yield* fromSeed(yield* loadSeed(fs, path, dir))
  }),
)
