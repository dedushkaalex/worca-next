import { RunIdSchema, RunWorktreeFailed, type RunId } from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository } from "@worca-next/db"
import { execFile } from "node:child_process"
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"

const run = (command: string, args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolvePromise, rejectPromise) => {
    execFile(command, [...args], (error, stdout) => {
      if (error !== null) {
        rejectPromise(new Error("git command failed"))
        return
      }

      resolvePromise(stdout)
    })
  })

const MARKER = ".worca-run.json"

/** Copy fallback exclusions (documented in docs/domain/worktree.md). */
const COPY_EXCLUDES = new Set([
  ".git",
  "node_modules",
  ".tools",
  ".pnpm-store",
  ".worca",
  "dist",
  ".turbo",
])

interface Marker {
  readonly runId: string
  readonly mode: "git" | "copy"
  readonly repo?: string | undefined
  readonly baseRef?: string | undefined
}

const envValue = (env: NodeJS.ProcessEnv, key: string): string | undefined => {
  const raw = env[key]

  return raw === undefined || raw.trim().length === 0 ? undefined : raw.trim()
}

const worktreesRoot = (workspacePath: string, env: NodeJS.ProcessEnv): string =>
  envValue(env, "WORCA_WORKTREES_DIR") ?? join(workspacePath, ".worca", "worktrees")

const fail = (reason: string): RunWorktreeFailed => new RunWorktreeFailed({ reason })

const isGitRepo = async (workspacePath: string): Promise<boolean> => {
  try {
    const stdout = await run("git", ["-C", workspacePath, "rev-parse", "--is-inside-work-tree"])

    return stdout.trim() === "true"
  } catch {
    return false
  }
}

const currentBranch = async (workspacePath: string): Promise<string | undefined> => {
  try {
    const stdout = await run("git", ["-C", workspacePath, "rev-parse", "--abbrev-ref", "HEAD"])

    return stdout.trim() || undefined
  } catch {
    return undefined
  }
}

const branchExists = async (workspacePath: string, branch: string): Promise<boolean> => {
  try {
    await run("git", ["-C", workspacePath, "rev-parse", "--verify", `refs/heads/${branch}`])

    return true
  } catch {
    return false
  }
}

const MarkerSchema = Schema.Struct({
  runId: Schema.String,
  mode: Schema.Literals(["git", "copy"]),
  repo: Schema.optional(Schema.String),
  baseRef: Schema.optional(Schema.String),
})

const readMarker = async (workdir: string): Promise<Marker | undefined> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(workdir, MARKER), "utf8"))

    return Schema.decodeUnknownSync(MarkerSchema)(parsed)
  } catch {
    return undefined
  }
}

const writeMarker = (workdir: string, marker: Marker): Promise<void> =>
  writeFile(join(workdir, MARKER), JSON.stringify(marker), "utf8")

const listDir = (path: string): Effect.Effect<ReadonlyArray<string>> =>
  Effect.promise(() => readdir(path).catch(() => [] as string[]))

const copyWorkspace = async (source: string, target: string): Promise<void> => {
  await cp(source, target, {
    recursive: true,
    filter: (path) => {
      const name = path.split("/").at(-1) ?? ""

      return !COPY_EXCLUDES.has(name)
    },
  })
}

const prepareGit = async (input: {
  readonly runId: RunId
  readonly workspacePath: string
  readonly workdir: string
}): Promise<Marker> => {
  const branch = `worca/${input.runId}`
  const baseRef = await currentBranch(input.workspacePath)

  const args = (await branchExists(input.workspacePath, branch))
    ? ["-C", input.workspacePath, "worktree", "add", input.workdir, branch]
    : ["-C", input.workspacePath, "worktree", "add", input.workdir, "-b", branch]

  try {
    await run("git", args)
  } catch (error) {
    throw fail(`git worktree add failed: ${String(error)}`)
  }

  const marker: Marker = {
    runId: input.runId,
    mode: "git",
    repo: input.workspacePath,
    ...(baseRef === undefined ? {} : { baseRef }),
  }

  await writeMarker(input.workdir, marker)

  return marker
}

const prepareCopy = async (input: {
  readonly runId: RunId
  readonly workspacePath: string
  readonly workdir: string
}): Promise<Marker> => {
  try {
    await copyWorkspace(input.workspacePath, input.workdir)
  } catch (error) {
    throw fail(`workspace copy failed: ${String(error)}`)
  }

  const marker: Marker = { runId: input.runId, mode: "copy" }

  await writeMarker(input.workdir, marker)

  return marker
}

const removeWorkdir = async (workspacePath: string, workdir: string): Promise<void> => {
  const marker = await readMarker(workdir)

  if (marker?.mode === "git" && marker.repo !== undefined) {
    try {
      await run("git", ["-C", marker.repo, "worktree", "remove", "--force", workdir])
      return
    } catch {
      // Fall through to a plain removal; a stale worktree is swept on restart.
    }
  }

  await rm(workdir, { recursive: true, force: true })

  if (marker?.mode === "git" && marker.repo !== undefined) {
    try {
      await run("git", ["-C", marker.repo, "worktree", "prune"])
    } catch {
      // best effort
    }
  }
}

const cleanupWorkdir =
  (options: WorktreeOptions) =>
  (input: { readonly runId: RunId; readonly workspacePath: string }): Effect.Effect<void> =>
    Effect.tryPromise({
      try: () =>
        removeWorkdir(
          input.workspacePath,
          join(worktreesRoot(input.workspacePath, options.env ?? process.env), input.runId),
        ),
      catch: (cause) => fail(String(cause)),
    }).pipe(Effect.ignore)

export interface PrepareInput {
  readonly runId: RunId
  readonly workspacePath: string
}

export interface PrepareResult {
  readonly workdir: string
  readonly mode: "git" | "copy"
  readonly baseRef?: string
}

export interface WorktreeOptions {
  readonly env?: NodeJS.ProcessEnv | undefined
  readonly mode?: "auto" | "git" | "copy" | undefined
}

/** One worktree/copy per run (T5.6). git projects get `git worktree add
 *  <root>/<runId> -b worca/<runId>`; non-git projects get an isolated copy with
 *  documented exclusions. Prepares are serialized so two creates cannot collide
 *  on the same path; re-preparing an existing workdir reuses it when the marker
 *  matches (crash/resume). */
export class WorktreeService extends Context.Service<
  WorktreeService,
  {
    readonly prepare: (input: PrepareInput) => Effect.Effect<PrepareResult, RunWorktreeFailed>
    readonly cleanup: (input: {
      readonly runId: RunId
      readonly workspacePath: string
    }) => Effect.Effect<void>
    /** Best-effort startup sweep: removes dirs of missing/terminal runs, keeps
     *  failed (D-M2-3) and live ones. */
    readonly sweep: Effect.Effect<{ readonly removed: number }>
  }
>()("worca-next/server/WorktreeService") {
  /** Test/no-isolation double: predictable path, no filesystem writes. */
  static readonly layerMemory = Layer.succeed(
    WorktreeService,
    WorktreeService.of({
      prepare: (input) =>
        Effect.succeed({ workdir: join(tmpdir(), "worca-worktrees", input.runId), mode: "copy" }),
      cleanup: () => Effect.void,
      sweep: Effect.succeed({ removed: 0 }),
    }),
  )

  static readonly layer = (options: WorktreeOptions = {}) =>
    Layer.effect(
      WorktreeService,
      Effect.gen(function* () {
        const lock = yield* Semaphore.make(1)
        const projects = yield* ProjectsRepository
        const runs = yield* RunsRepository

        const prepare = (input: PrepareInput): Effect.Effect<PrepareResult, RunWorktreeFailed> =>
          lock.withPermits(1)(
            Effect.tryPromise({
              try: async (): Promise<PrepareResult> => {
                const root = worktreesRoot(input.workspacePath, options.env ?? process.env)
                const workdir = join(root, input.runId)
                const existing = await readMarker(workdir)

                if (existing?.runId === input.runId) {
                  return {
                    workdir,
                    mode: existing.mode,
                    ...(existing.baseRef === undefined ? {} : { baseRef: existing.baseRef }),
                  }
                }

                await mkdir(root, { recursive: true })

                const useGit =
                  options.mode !== "copy" &&
                  (options.mode === "git" || (await isGitRepo(input.workspacePath)))

                const marker = useGit
                  ? await prepareGit({ ...input, workdir })
                  : await prepareCopy({ ...input, workdir })

                return {
                  workdir,
                  mode: marker.mode,
                  ...(marker.baseRef === undefined ? {} : { baseRef: marker.baseRef }),
                }
              },
              catch: (error) => (error instanceof RunWorktreeFailed ? error : fail(String(error))),
            }),
          )

        const cleanup = cleanupWorkdir(options)

        const sweep = Effect.gen(function* () {
          const allProjects = yield* projects.list.pipe(Effect.orDie)
          let removed = 0

          for (const project of allProjects) {
            const root = worktreesRoot(project.workspacePath, options.env ?? process.env)

            const entries = yield* listDir(root)

            for (const entry of entries) {
              const runId = Option.getOrUndefined(Schema.decodeOption(RunIdSchema)(entry))

              if (runId === undefined) {
                continue
              }

              const found = yield* runs.findById(runId).pipe(Effect.orDie)

              const terminal =
                Option.isSome(found) &&
                (found.value.status === "done" || found.value.status === "cancelled")

              if (Option.isNone(found) || terminal) {
                yield* cleanup({ runId, workspacePath: project.workspacePath })
                removed += 1
              }
            }
          }

          return { removed }
        })

        return WorktreeService.of({ prepare, cleanup, sweep })
      }),
    )
}
