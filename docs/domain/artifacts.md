# Artifacts & storage v0 (T5.5e)

Status: **M2.0**. Local-FS `ArtifactStore` in `packages/execution/src/artifact-store.ts`
plus read endpoints under `/api/runs/:id/artifacts`. No UI (T6.2c-2), no remote
storage, no retention/GC beyond delete-on-run-delete (FK cascade).

## 1. Port

`ArtifactStore` is the only place that touches artifact bytes:

- `write({runId, nodeExecutionId, attempt, kind, filename?, mediaType?, bytes})`
  returns `{storageRef, sha256, byteSize}`; atomic temp-file + rename, digest and
  size computed by the store;
- `read(storageRef)` returns bytes (content endpoint streams them);
- `stat(storageRef)` and `delete(storageRef)`.
- failures are the typed `ArtifactStoreError` (`invalid-ref | not-found | io`).

`storage_ref` is a **POSIX path relative to the store root**, never absolute and
never containing `..`. The store refuses absolute refs, traversal (`..`), empty
segments and unsafe characters (node execution ids may contain `@`).

Root: `WORCA_STORE_DIR`, default `~/.worca/store`. `ArtifactStore.layer({root})`
for production, `ArtifactStore.layerMemory` for tests (same ref/digest contract,
no FS).

## 2. Layout

```
runs/<runId>/
  task.md                       # task node (node_execution_id = null)
  diff.patch                    # git diff of the run worktree (T5.6 git mode)
  nodes/<nodeExecutionId>/<attempt>/
    <portId>.md|.json|.txt      # outputs
    verdict.json                # verdict agents
    stdout.log                  # adapter log transcript, bounded 2 MiB + marker
    session.json                # OMP session ref {name,path,nodeExecutionId,attempt}
```

The `<attempt>` segment is the T5.5e concretisation of the contract's `nodes/…`
layout (artifacts are immutable per attempt; a retry writes a new directory). The
executor's agent workspace still writes outputs under `<workdir>/.worca/runs` for
upstream input paths; those are transient, the store copy is the durable artifact.

## 3. Capture (executor)

- **task** — `task.md` from the run prompt (run-level, attempt 0).
- **output** — each declared, non-`void` port file after the session (`<port>.<ext>`);
  `application/json` outputs are validated before the store write.
- **verdict** — `verdict.json` for verdict agents (kind `verdict`).
- **log** — `stdout.log` from buffered adapter `log` events; truncated at 2 MiB with
  `[worca: stdout.log truncated at 2 MiB]` and still stored.
- **session** — JSON metadata (`name`, external OMP session path, nodeExecutionId,
  attempt) only; the OMP session file is **not copied**. A subsequent resume can
  read the pointer.
- **diff** — `git diff <baseRef>` of the run worktree when `runs.workdir_path` exists
  and the T5.6 marker is git mode with a `baseRef`; run-level, truncated at 2 MiB.
  Copy-mode workspaces produce no diff artifact.

Every artifact row is written through `ArtifactsRepository` with `runId`,
`nodeExecutionId`, `kind`, `mediaType`, `byteSize`, `sha256`, relative
`storageRef`, `attempt`; rows are append-only.

## 4. Read API

- `GET /api/runs/:id/artifacts` → **200** `ArtifactDto[]` newest-first
  (`createdAt DESC, id DESC`): `id, runId, nodeExecutionId, kind, mediaType,
  byteSize, sha256, attempt, createdAt`. `storageRef`/storage paths never leak.
  404 unknown run.
- `GET /api/runs/:id/artifacts/:artifactId/content` → streamed bytes with
  `Content-Type` from `mediaType`, `Content-Disposition: inline; filename="…"`,
  `X-Worca-Sha256`. 404 when the run/artifact is unknown or the artifact belongs
  to another run; every storage-level traversal is refused by the store.
- Missing bytes behind an existing row currently map to 404 (v0; retention can
  introduce 410-Gone later). Storage IO/invalid-ref failures map to a 500 instead
  of masquerading as 404.

## 5. Lifecycle / retention

Artifacts are immutable and removed only with their run (`artifacts.run_id` FK
`ON DELETE CASCADE`). There is no GC/quota/retention worker in M2.0; the
`delete(storageRef)` port and the cascade are the v0 hooks.

## 6. CLI

The frozen M1 CLI table has no `runs artifacts`/`runs artifact` commands (T6.x
owns the CLI surface), so T5.5e deliberately ships API-only and records this gap
here; no CLI command was added.

## 7. Tests

`artifact-store.test.ts`: atomic write/digest/size/read/stat/delete, traversal
and absolute-ref refusal, bounded 2 MiB log marker, memory parity, worktree diff
(git baseRef vs copy mode). `workflow-executor.test.ts`: a fake-OMP 3-node run
persists task/output/log/session rows with relative refs and readable bytes.
`artifacts.test.ts`: list/content 200, headers/digest, no storageRef leak,
404 unknown run/artifact/foreign artifact.
