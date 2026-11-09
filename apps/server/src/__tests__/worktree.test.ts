import { ProjectIdSchema, RunIdSchema, type RunId } from "@worca-next/contracts"
import { ProjectsRepository, RunsRepository } from "@worca-next/db"
import { Run } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { afterAll, describe, expect, it as vitestIt } from "vitest"
import { DateTime, Effect, Layer, Schema } from "effect"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join, relative, resolve } from "node:path"
import { WorktreeService } from "../worktree.ts"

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
const PROJECT_ID = Schema.decodeSync(ProjectIdSchema)("00000000-0000-4000-8000-000000000101")
const RUN_A = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000102")
const RUN_B = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000103")
const AT = DateTime.makeUnsafe("2026-03-03T00:00:00.000Z")

const git = (cwd: string, args: ReadonlyArray<string>): Promise<string> =>
  run("git", ["-C", cwd, ...args])

const REPO_ROOT = (await git(process.cwd(), ["rev-parse", "--show-toplevel"])).trim()

const isInside = (parent: string, child: string): boolean => {
  const rel = relative(resolve(parent), resolve(child))

  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

/** Fixture roots must live outside the checkout: a repo-internal TMPDIR used to
 *  make git commands run against the enclosing repository (rogue `init` commit). */
const outsideRoot = async (prefix: string): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), prefix))

  if (isInside(REPO_ROOT, root)) {
    await rm(root, { recursive: true, force: true })
    throw new Error(
      `TMPDIR is inside the checkout (${root}); set TMPDIR to a directory outside ${REPO_ROOT}`,
    )
  }

  return root
}

const makeGitProject = async (): Promise<string> => {
  const dir = await outsideRoot("worca-wt-git-")

  await git(dir, ["init", "-q", "-b", "main"])
  await git(dir, ["config", "user.email", "t@example.com"])
  await git(dir, ["config", "user.name", "t"])
  await writeFile(join(dir, "README.md"), "# project\n", "utf8")
  await git(dir, ["add", "."])
  await git(dir, ["commit", "-q", "-m", "init"])

  return dir
}

const makePlainProject = async (): Promise<string> => {
  const dir = await outsideRoot("worca-wt-plain-")

  await writeFile(join(dir, "README.md"), "# project\n", "utf8")
  await mkdir(join(dir, "node_modules", "pkg"), { recursive: true })
  await writeFile(join(dir, "node_modules", "pkg", "index.js"), "//\n", "utf8")

  return dir
}

const projectLayer = (workspacePath: string) => {
  const seed = Effect.gen(function* () {
    const repository = yield* ProjectsRepository
    const project = {
      id: PROJECT_ID,
      name: "p",
      workspacePath,
      createdAt: AT,
      updatedAt: AT,
    }

    yield* repository.insert(project).pipe(Effect.orDie)

    return repository
  })

  const base = Layer.effect(ProjectsRepository, seed)

  return Layer.provide(base, ProjectsRepository.layerMemory)
}

const testLayer = (workspacePath: string, worktreesDir: string) => {
  const service = WorktreeService.layer({
    env: { WORCA_WORKTREES_DIR: worktreesDir },
    mode: "auto",
  })
  const deps = Layer.mergeAll(projectLayer(workspacePath), RunsRepository.layerMemory)

  return Layer.provideMerge(service, deps)
}

const branchOf = (cwd: string): Effect.Effect<string> =>
  Effect.promise(() =>
    git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).then((branch) => branch.trim()),
  )

const runOf = (id: RunId, status: Run["status"] = "working") =>
  new Run({ id, prompt: "p", status, createdAt: AT, updatedAt: AT, startedAt: AT })

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  )

const existsEffect = (path: string): Effect.Effect<boolean> => Effect.promise(() => exists(path))

const repoState = async (): Promise<string> =>
  `${(await git(REPO_ROOT, ["rev-parse", "HEAD"])).trim()}\n${await git(REPO_ROOT, ["status", "--porcelain"])}`

const REPO_BEFORE = await repoState()

const GIT = await makeGitProject()
const PLAIN = await makePlainProject()
const GIT_ROOT = await outsideRoot("worca-wt-root-")
const PLAIN_ROOT = await outsideRoot("worca-wt-root-")

afterAll(async () => {
  const after = await repoState()

  if (after !== REPO_BEFORE) {
    throw new Error(`worktree tests mutated the enclosing repository at ${REPO_ROOT}`)
  }

  await rm(GIT, { recursive: true, force: true })
  await rm(PLAIN, { recursive: true, force: true })
  await rm(GIT_ROOT, { recursive: true, force: true })
  await rm(PLAIN_ROOT, { recursive: true, force: true })
})

layer(testLayer(GIT, GIT_ROOT))("WorktreeService (git project)", (it) => {
  it.effect("creates a worktree with a worca/<runId> branch and records it", () =>
    Effect.gen(function* () {
      const worktrees = yield* WorktreeService
      const prepared = yield* worktrees.prepare({ runId: RUN_A, workspacePath: GIT })

      assert.strictEqual(prepared.mode, "git")
      assert.strictEqual(prepared.workdir, join(GIT_ROOT, RUN_A))
      assert.isTrue(yield* existsEffect(prepared.workdir))

      const branch = yield* branchOf(prepared.workdir)

      assert.strictEqual(branch, `worca/${RUN_A}`)
    }),
  )

  it.effect("re-prepare is idempotent (resume reuses the same worktree)", () =>
    Effect.gen(function* () {
      const worktrees = yield* WorktreeService
      const first = yield* worktrees.prepare({ runId: RUN_A, workspacePath: GIT })
      const second = yield* worktrees.prepare({ runId: RUN_A, workspacePath: GIT })

      assert.strictEqual(first.workdir, second.workdir)
    }),
  )

  it.effect("two runs get distinct worktrees (no shared files)", () =>
    Effect.gen(function* () {
      const worktrees = yield* WorktreeService
      const a = yield* worktrees.prepare({ runId: RUN_A, workspacePath: GIT })
      const b = yield* worktrees.prepare({ runId: RUN_B, workspacePath: GIT })

      assert.notStrictEqual(a.workdir, b.workdir)
      assert.isTrue(yield* existsEffect(join(a.workdir, "README.md")))
      assert.isTrue(yield* existsEffect(join(b.workdir, "README.md")))
    }),
  )

  it.effect("sweep removes terminal/missing runs and keeps failed ones", () =>
    Effect.gen(function* () {
      const worktrees = yield* WorktreeService
      const runs = yield* RunsRepository
      const done = yield* worktrees.prepare({ runId: RUN_A, workspacePath: GIT })
      const failed = yield* worktrees.prepare({ runId: RUN_B, workspacePath: GIT })

      yield* runs.insertExecution({
        run: runOf(RUN_A, "done"),
        engine: "mock",
        graphSnapshotHash: undefined,
      })
      yield* runs.insertExecution({
        run: runOf(RUN_B, "failed"),
        engine: "mock",
        graphSnapshotHash: undefined,
      })

      const result = yield* worktrees.sweep

      assert.strictEqual(result.removed, 1)
      assert.isFalse(yield* existsEffect(done.workdir))
      assert.isTrue(yield* existsEffect(failed.workdir))
    }),
  )
})

layer(testLayer(PLAIN, PLAIN_ROOT))("WorktreeService (copy fallback)", (it) => {
  it.effect("copies the workspace without node_modules/.git and cleans up", () =>
    Effect.gen(function* () {
      const worktrees = yield* WorktreeService
      const prepared = yield* worktrees.prepare({ runId: RUN_A, workspacePath: PLAIN })

      assert.strictEqual(prepared.mode, "copy")
      assert.isTrue(yield* existsEffect(join(prepared.workdir, "README.md")))
      assert.isFalse(yield* existsEffect(join(prepared.workdir, "node_modules")))

      yield* worktrees.cleanup({ runId: RUN_A, workspacePath: PLAIN })

      assert.isFalse(yield* existsEffect(prepared.workdir))
    }),
  )
})

describe("T5.6a fixture isolation", () => {
  vitestIt("creates every fixture root outside the enclosing checkout", () => {
    for (const root of [GIT, PLAIN, GIT_ROOT, PLAIN_ROOT]) {
      expect(isInside(REPO_ROOT, root)).toBe(false)
    }
  })

  vitestIt("refuses a TMPDIR inside the checkout without touching the repo", async () => {
    const inside = await mkdtemp(join(REPO_ROOT, ".tmp-t56a-repro-"))
    const before = await repoState()
    const previous = process.env["TMPDIR"]

    process.env["TMPDIR"] = inside

    try {
      await expect(outsideRoot("worca-wt-repro-")).rejects.toThrow(/TMPDIR is inside the checkout/u)
    } finally {
      if (previous === undefined) {
        delete process.env["TMPDIR"]
      } else {
        process.env["TMPDIR"] = previous
      }

      await rm(inside, { recursive: true, force: true })
    }

    expect(await repoState()).toBe(before)
  })
})
