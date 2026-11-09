import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"

const MARKER = ".worca-run.json"
const MAX_PATCH_BYTES = 2 * 1024 * 1024

const git = (cwd: string, args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolvePromise, rejectPromise) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error !== null) {
          rejectPromise(
            new Error(`git ${args.join(" ")} failed: ${error.message} ${stderr}`.trim()),
          )

          return
        }

        resolvePromise(stdout)
      },
    )
  })

/** The run-level `diff.patch` (T5.6): only a git worktree with a baseRef in its
 *  marker yields a patch; copy-mode workspaces have no meaningful git diff. */
export const worktreeDiff = async (workdir: string): Promise<string | undefined> => {
  try {
    const marker: unknown = JSON.parse(await readFile(join(workdir, MARKER), "utf8"))

    const baseRef =
      typeof marker === "object" && marker !== null
        ? (marker as { baseRef?: unknown }).baseRef
        : undefined

    if (typeof baseRef !== "string" || baseRef.length === 0) {
      return undefined
    }

    // Intent-to-add makes new agent-created files visible to `git diff`.
    await git(workdir, ["add", "-N", "-A"])

    const patch = await git(workdir, ["diff", "--no-color", baseRef])

    return patch.length > MAX_PATCH_BYTES
      ? `${patch.slice(0, MAX_PATCH_BYTES)}\n[worca: diff.patch truncated at 2 MiB]\n`
      : patch
  } catch {
    return undefined
  }
}
