/* eslint-disable max-lines -- the worktree service keeps its git/copy/sweep contract in one unit */
import { RunIdSchema, RunWorktreeFailed, type RunId } from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository } from "@worca-next/db"
import type { Run } from "@worca-next/domain"
import { execFile } from "node:child_process"
import { cp, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"

const MARKER = ".worca-run.json"

const COPY_EXCLUDES = new Set([
  ".git",
  "node_modules",
  ".tools",
  ".pnpm-store",
  ".worca",
  "dist",
  ".turbo",
])

const run = (command: string, args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolvePromise, rejectPromise) => {
    execFile(command, [...args], (error, stdout, stderr) => {
      if (error !== null) {
        rejectPromise(new Error(`git ${args.join(" ")} failed: ${error.message} ${stderr}`.trim()))
        return
      }

      resolvePromise(stdout)
    })
  })

interface Marker {
  readonly runId: string
  readonly mode: "git" | "copy"
  readonly repo?: string | undefined
  readonly baseRef?: string | undefined
}

const MarkerSchema = Schema.Struct({
  runId: Schema.String,
  mode: Schema.Literals(["git", "copy"]),
  repo: Schema.optional(Schema.String),
  baseRef: Schema.optional(Schema.String),
})

const envValue = (env: NodeJS.ProcessEnv, key: string): string | undefined => {
  const raw = env[key]

  return raw === undefined || raw.trim().length === 0 ? undefined : raw.trim()
}

const worktreesRoot = (workspacePath: string, env: NodeJS.ProcessEnv): string =>
  envValue(env, "WORCA_WORKTREES_DIR") ?? join(workspacePath, ".worca", "worktrees")

const keepWorktrees = (env: NodeJS.ProcessEnv): boolean =>
  envValue(env, "WORCA_KEEP_WORKTREES") === "1"

const configuredMode = (env: NodeJS.ProcessEnv): "auto" | "git" | "copy" => {
  const raw = envValue(env, "WORCA_RUN_WORKSPACE_MODE")

  return raw === "git" || raw === "copy" ? raw : "auto"
}

const fail = (reason: string): RunWorktreeFailed => new RunWorktreeFailed({ reason })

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

const isGitRepo = async (workspacePath: string): Promise<boolean> => {
  try {
    return (
      (await run("git", ["-C", workspacePath, "rev-parse", "--is-inside-work-tree"])).trim() ===
      "true"
    )
  } catch {
    return false
  }
}

const baseCommit = async (workspacePath: string): Promise<string | undefined> => {
  try {
    return (await run("git", ["-C", workspacePath, "rev-parse", "HEAD"])).trim() || undefined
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

const copyWorkspace = async (source: string, target: string): Promise<void> => {
  await cp(source, target, {
    recursive: true,
    filter: (path) => !COPY_EXCLUDES.has(path.split("/").at(-1) ?? ""),
  })
}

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

const reused = (marker: Marker, input: PrepareInput, workdir: string): PrepareResult => {
  if (marker.runId !== input.runId) {
    throw fail(`worktree path is owned by another run: ${workdir}`)
  }

  if (marker.repo !== undefined && marker.repo !== input.workspacePath) {
    throw fail(`worktree marker points at another workspace: ${marker.repo}`)
  }

  return {
    workdir,
    mode: marker.mode,
    ...(marker.baseRef === undefined ? {} : { baseRef: marker.baseRef }),
  }
}

const existingWorktree = async (
  workdir: string,
  input: PrepareInput,
): Promise<PrepareResult | undefined> => {
  const marker = await readMarker(workdir)

  if (marker === undefined) {
    return undefined
  }

  const result = reused(marker, input, workdir)

  if (result.mode === "git" && !(await registeredWorktree(input.workspacePath, workdir))) {
    // The marker survived but git's admin entry did not (crash / manual prune):
    // rebuild instead of handing out a dangling worktree.
    await rm(workdir, { recursive: true, force: true })

    return undefined
  }

  return result
}

const prepareGit = async (input: PrepareInput, workdir: string): Promise<Marker> => {
  const branch = `worca/${input.runId}`
  const baseRef = await baseCommit(input.workspacePath)

  const branchArgs = (await branchExists(input.workspacePath, branch))
    ? ["-C", input.workspacePath, "worktree", "add", workdir, branch]
    : ["-C", input.workspacePath, "worktree", "add", workdir, "-b", branch]

  try {
    await run("git", branchArgs)
  } catch (error) {
    throw fail(`git worktree add failed: ${String(error)}`)
  }

  const marker: Marker = {
    runId: input.runId,
    mode: "git",
    repo: input.workspacePath,
    ...(baseRef === undefined ? {} : { baseRef }),
  }

  await writeMarker(workdir, marker)

  return marker
}

const prepareCopy = async (input: PrepareInput, workdir: string): Promise<Marker> => {
  try {
    await copyWorkspace(input.workspacePath, workdir)
  } catch (error) {
    throw fail(`workspace copy failed: ${String(error)}`)
  }

  const marker: Marker = { runId: input.runId, mode: "copy" }

  await writeMarker(workdir, marker)

  return marker
}

const canonical = (path: string): Promise<string> => realpath(path).catch(() => resolve(path))

const registeredWorktree = async (workspacePath: string, workdir: string): Promise<boolean> => {
  try {
    const listing = await run("git", ["-C", workspacePath, "worktree", "list", "--porcelain"])
    const expected = await canonical(workdir)

    const paths = listing
      .split("\n")
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice("worktree ".length))

    const matches = await Promise.all(
      paths.map(async (path) => (await canonical(path)) === expected),
    )

    return matches.includes(true)
  } catch {
    return false
  }
}

const adoptOrClear = async (
  input: PrepareInput,
  workdir: string,
): Promise<PrepareResult | undefined> => {
  const found = await stat(workdir).catch(() => {
    // Missing directory: no marker to adopt.
  })

  if (found === undefined) {
    return undefined
  }

  if (await registeredWorktree(input.workspacePath, workdir)) {
    const baseRef = await baseCommit(input.workspacePath)

    const marker: Marker = {
      runId: input.runId,
      mode: "git",
      repo: input.workspacePath,
      ...(baseRef === undefined ? {} : { baseRef }),
    }

    await writeMarker(workdir, marker)

    return { workdir, mode: "git", ...(baseRef === undefined ? {} : { baseRef }) }
  }

  // A directory without a valid marker is an incomplete prepare (crash) and
  // cannot be trusted: remove it and rebuild.
  await rm(workdir, { recursive: true, force: true })

  return undefined
}

const prepareFresh = async (
  options: WorktreeOptions,
  input: PrepareInput,
  workdir: string,
): Promise<PrepareResult> => {
  const env = options.env ?? process.env
  const mode = options.mode ?? configuredMode(env)
  const useGit = mode !== "copy" && (mode === "git" || (await isGitRepo(input.workspacePath)))
  const marker = useGit ? await prepareGit(input, workdir) : await prepareCopy(input, workdir)

  return {
    workdir,
    mode: marker.mode,
    ...(marker.baseRef === undefined ? {} : { baseRef: marker.baseRef }),
  }
}

const prepareWorktree = async (
  options: WorktreeOptions,
  input: PrepareInput,
): Promise<PrepareResult> => {
  const root = worktreesRoot(input.workspacePath, options.env ?? process.env)
  const workdir = join(root, input.runId)

  if (resolve(workdir) === resolve(input.workspacePath)) {
    throw fail("worktree path equals the source workspace")
  }

  const existing = await existingWorktree(workdir, input)

  if (existing !== undefined) {
    return existing
  }

  await mkdir(root, { recursive: true })

  const adopted = await adoptOrClear(input, workdir)

  return adopted ?? prepareFresh(options, input, workdir)
}

const forgedMarker = (marker: Marker | undefined, workspacePath: string): boolean =>
  marker?.repo !== undefined && marker.repo !== workspacePath

const removeGitWorktree = async (marker: Marker | undefined, workdir: string): Promise<boolean> => {
  if (marker?.mode !== "git" || marker.repo === undefined) {
    return false
  }

  try {
    await run("git", ["-C", marker.repo, "worktree", "remove", "--force", workdir])

    return true
  } catch {
    return false
  }
}

const removeWorkdir = async (workspacePath: string, workdir: string): Promise<void> => {
  const marker = await readMarker(workdir)

  if (forgedMarker(marker, workspacePath)) {
    // A forged/stale marker must never drive git against another checkout.
    await rm(workdir, { recursive: true, force: true })
    return
  }

  if (await removeGitWorktree(marker, workdir)) {
    return
  }

  await rm(workdir, { recursive: true, force: true })

  if (marker?.repo !== undefined) {
    try {
      await run("git", ["-C", marker.repo, "worktree", "prune"])
    } catch {
      // Best effort: a stale admin entry is pruned on the next sweep.
    }
  }
}

const cleanupWorkdir =
  (options: WorktreeOptions) =>
  (input: { readonly runId: RunId; readonly workspacePath: string }): Effect.Effect<void> =>
    keepWorktrees(options.env ?? process.env)
      ? Effect.void
      : Effect.tryPromise({
          try: () =>
            removeWorkdir(
              input.workspacePath,
              join(worktreesRoot(input.workspacePath, options.env ?? process.env), input.runId),
            ),
          catch: (cause) => fail(String(cause)),
        }).pipe(Effect.ignore)

const markerRunId = async (
  root: string,
  entry: string,
): Promise<{ readonly runId: RunId; readonly workdir: string } | undefined> => {
  const runId = Option.getOrUndefined(Schema.decodeOption(RunIdSchema)(entry))
  const marker = await readMarker(join(root, entry))

  return runId === undefined || marker === undefined || marker.runId !== runId
    ? undefined
    : { runId, workdir: join(root, entry) }
}

const removable = (status: Run["status"] | undefined): boolean =>
  status === undefined || status === "done" || status === "cancelled"

const sweepEntry = async (
  deps: { readonly runs: RunsRepository["Service"] },
  target: {
    readonly project: { readonly workspacePath: string }
    readonly root: string
    readonly entry: string
  },
): Promise<boolean> => {
  const owned = await markerRunId(target.root, target.entry)

  if (owned === undefined) {
    return false
  }

  const found = await Effect.runPromise(deps.runs.findById(owned.runId).pipe(Effect.orDie))
  const status = Option.isSome(found) ? found.value.status : undefined

  if (!removable(status)) {
    return false
  }

  await removeWorkdir(target.project.workspacePath, owned.workdir)

  return true
}

const sweep = (
  options: WorktreeOptions,
  deps: {
    readonly projects: ProjectsRepository["Service"]
    readonly runs: RunsRepository["Service"]
  },
): Effect.Effect<{ readonly removed: number }> =>
  Effect.gen(function* () {
    if (keepWorktrees(options.env ?? process.env)) {
      return { removed: 0 }
    }

    const projects = yield* deps.projects.list.pipe(Effect.orDie)
    let removed = 0

    for (const project of projects) {
      const root = worktreesRoot(project.workspacePath, options.env ?? process.env)
      const entries = yield* listDir(root)

      for (const entry of entries) {
        const target = { project, root, entry }

        if (yield* Effect.promise(() => sweepEntry(deps, target))) {
          removed += 1
        }
      }
    }

    return { removed }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("worktree.sweep-failed").pipe(
        Effect.annotateLogs({ cause: String(cause) }),
        Effect.as({ removed: 0 }),
      ),
    ),
  )

/** One worktree/copy per run (T5.6). git projects get
 *  `git worktree add <root>/<runId> -b worca/<runId>`; others get an isolated
 *  copy. Prepares are serialized in-process; re-preparing reuses the marker. */
export class WorktreeService extends Context.Service<
  WorktreeService,
  {
    readonly prepare: (input: PrepareInput) => Effect.Effect<PrepareResult, RunWorktreeFailed>
    readonly cleanup: (input: {
      readonly runId: RunId
      readonly workspacePath: string
    }) => Effect.Effect<void>
    readonly sweep: Effect.Effect<{ readonly removed: number }>
  }
>()("worca-next/server/WorktreeService") {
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

        return WorktreeService.of({
          prepare: (input) =>
            lock.withPermits(1)(
              Effect.tryPromise({
                try: () => prepareWorktree(options, input),
                catch: (error) =>
                  error instanceof RunWorktreeFailed ? error : fail(String(error)),
              }),
            ),
          cleanup: cleanupWorkdir(options),
          sweep: sweep(options, { projects, runs }),
        })
      }),
    )
}
