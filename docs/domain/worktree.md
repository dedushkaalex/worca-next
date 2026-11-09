# Worktree-per-run isolation (T5.6)

Every project/workflow run executes in its own directory so two runs (or a run and
the operator) never write the same files. Prompt-only legacy runs keep the M1
behaviour (`WORCA_OMP_CWD`).

## Layout and configuration

- Root: `WORCA_WORKTREES_DIR` (absolute or relative), default
  `<project.workspacePath>/.worca/worktrees` — outside the project's tracked files.
- Per run: `<root>/<runId>`.
- `WORCA_RUN_WORKSPACE_MODE=auto|git|copy` (default `auto`): `auto` uses a git
  worktree when the workspace is a git repository, otherwise a copy; `git` forces
  the worktree path and fails on non-git sources; `copy` always copies.
- `WORCA_KEEP_WORKTREES=1` disables cleanup (debugging).
- Git mode: `git worktree add <root>/<runId> -b worca/<runId>` from the project
  workspace HEAD. If `worca/<runId>` already exists (crash/resume), the existing
  branch is attached instead of failing. The base branch/ref is recorded in the
  worktree marker for the later diff artifact (T5.5e).
- Copy fallback exclusions: `.git`, `node_modules`, `.tools`, `.pnpm-store`,
  `.worca`, `dist`, `.turbo`. The copy is a plain directory, not a git checkout.
- The project's workspace checkout is never modified (invariant): worktree/copy
  only, no writes to `projects.workspace_path`.

## Marker and idempotent re-prepare

Each prepared directory contains `.worca-run.json`
(`{runId, mode, repo?, baseRef?}`). Re-preparing the same run reuses the directory
when the marker's `runId` matches, so the resume path after a crash is a no-op.
Prepares are serialized in-process (`Semaphore(1)`), so two concurrent creates
cannot collide on a path or branch.

## Failure

A prepare failure (not a git repo when `mode=git`, `git worktree add` error, copy
error, path already occupied by a different run's marker) fails the create with
the typed `RunWorktreeFailed` → API **422** `UNPROCESSABLE` (`worktree
unavailable: …`). The check runs before the run row and outbox command are
written, so a failed prepare persists **nothing**.

## Executor handoff

The resolved path is persisted in `runs.workdir_path` (DB-internal). The
execution backend reads the run activation and passes it as `config.cwd` on the
engine request; the OMP router merges it over the environment config, so agent
sessions run inside the isolated directory. If the column is absent (legacy run)
the OMP config keeps `WORCA_OMP_CWD`.

## Cleanup matrix (D-M2-3 frozen)

| Run outcome | Worktree/copy | Branch |
|---|---|---|
| `done` | removed after the diff/artifacts are captured (T5.5e); **until then it is kept** and the startup sweep removes it | kept |
| `cancelled` | removed by the cancel path immediately (and by the startup sweep) | kept |
| `failed` | **kept** for debugging (unless `WORCA_KEEP_WORKTREES=1`) | kept |
| `interrupted`/crash | kept; resume re-prepares/reuses; startup sweep removes only if the run row is missing or terminal | kept |

`WorktreeService.cleanup` removes the directory (git: `worktree remove --force`,
then `worktree prune`; copy: recursive removal) and never deletes the branch.

## Startup sweep and the non-durable window

The server runs `WorktreeService.sweep` at startup (best effort): for every project
root it removes `<runId>` directories whose run is missing from the DB or is
`done`/`cancelled`, and keeps failed/live ones. A crash can therefore leave:
orphan directories (swept next start), a `working` run with a dead session
(recovery marks `interrupted`), and OMP sessions that cannot be resumed by this
process. Nothing else is promised; the worktree itself is not an artifact store.

## Test/fixture safety (T5.6a)

Worktree and copy-fallback fixtures run `git init`/`git commit`; their temp roots must
never be inside the repository checkout. A repo-internal `TMPDIR` can make git resolve
against an enclosing repository (rogue `init` commit). The tests assert every fixture
root is outside `git rev-parse --show-toplevel`, guard the enclosing repo's
`HEAD`/`status --porcelain` before/after the suite, and a regression test proves a
repo-internal `TMPDIR` is rejected before any git command runs. Operators should keep
`TMPDIR` outside the checkout (see `docs/standards/TESTING.md` §8), and the service
rejects a resolved workdir that equals the source workspace.
