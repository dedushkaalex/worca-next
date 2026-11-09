# Guardrails (T5.3)

Guardrails choose **which OMP capabilities a run gets and how approval prompts
behave**. They are a *policy overlay*, not a security boundary — see the warning
below before relying on them.

Three built-in sets are frozen; a run may select one per create request, the
server has an environment default.

| mode | intent |
|---|---|
| `permissive` | all built-in tools, every approval auto-accepted |
| `normal` (default) | read/search + edits/writes/shell, writes auto-accepted, other actions ask |
| `strict` | read-only tools only, `always-ask` policy (read-only auto-approved), no shell/writes/network tools |

## Exact OMP mapping

> Allowlists target OMP's **RPC mode**, not its interactive tool catalog.
> In OMP 18.16.0, `find` is unavailable and `ask` is interactive-only; either
> name in `--tools` makes an RPC session fail at startup. File search uses
> `glob` and `grep`.

The compiler lives in `packages/engines/src/guardrails.ts` (pure:
`compileGuardrails`, `guardrailsModeOf`, `applyGuardrails`) and produces
`OmpConfig` fields only — the adapter still owns argv construction.

| mode | `tools` | `approvalMode` | `autoApprove` | `extraArgs` |
|---|---|---|---|---|
| `permissive` | *(unset: OMP default = all)* | *(unset)* | `true` (`--auto-approve`) | `--no-extensions --no-skills` |
| `normal` | `read,glob,grep,edit,write,bash,task,todo,web_search` | `write` | *(unset)* | `--no-extensions --no-skills` |
| `strict` | `read,glob,grep` | `always-ask` | *(unset)* | `--no-extensions --no-skills` |

- `normal`'s `write` approval mode follows OMP: file writes/edits are accepted,
  other tool actions (shell, network) still prompt according to OMP's policy.
- `strict` removes `bash`, `edit`, `write`, `task`, `todo` and `web_search`
  by allowlist; its approval policy is `always-ask` (OMP auto-approves read-only
  operations, so read-only tools do not prompt).
- Every set disables personal extension/skill discovery (`--no-extensions
  --no-skills`): guardrails describe built-in capability, not a user's local
  plugins. Explicit extension paths are never passed by the adapter.
- `permissive` does **not** add `--no-tools` and does not pass `--tools`: it is
  "OMP's full built-in toolset with approvals skipped".
- The guardrail fields always replace env-derived config fields: an operator
  cannot relax a run's chosen set via `WORCA_OMP_*`.

## Precedence

1. `CreateRunInput.guardrails` (validated by the API; invalid value → **400**
   `BAD_REQUEST`; the CLI `--guardrails` maps to it and an invalid flag value is
   exit `2` before any request);
2. `WORCA_OMP_GUARDRAILS` when the run omits the field (an unrecognized env value
   falls back to `normal`, deliberately not an API error);
3. `normal`.

The effective mode is resolved once when the engine session starts and is fixed
for that run's lifetime.

## Durability (M1 choice, documented)

The per-run mode is kept in an in-memory registry (`apps/server/src/guardrail-registry.ts`),
not in a database column. Justification: M1 execution is non-durable (T5.1b-2),
a restarted server cannot resume the OMP session it did not start, and the mode is
consumed at session start. A restart therefore loses only future-looking state;
new runs fall back to `WORCA_OMP_GUARDRAILS`/`normal`; entries are not evicted
during a process lifetime (one per created run — bounded by the non-durable M1
window). When run recovery lands, the mode must move into the persisted engine
config in the same change.

The effective mode of a run this process created is returned in `RunDto`
(`guardrails`) on create and on `GET /api/runs`/`GET /api/runs/:id`, so callers
can see what policy was applied without reading server internals; after a restart
the field is absent. The web form defaults to "Server default" (field omitted) so
`WORCA_OMP_GUARDRAILS` keeps working for web runs; the CLI omits the field unless
`--guardrails` is passed.

Mock runs accept the field (the API contract is engine-neutral) but the
deterministic mock engine ignores it — it has no tools.

## ⚠️ Not a sandbox

Guardrails restrict OMP's **built-in tool allowlist and approval policy**. They
are not OS-level isolation:

- `permissive`/`normal` allow shell execution and file writes with the server
  process's user, permissions and environment; `strict` removes those tools but
  OMP still runs with the server's permissions and can read anything that user
  can read if another tool path appears.
- Environment variables visible to the server are inherited by the OMP child
  (documented in `docs/domain/omp-adapter.md`); guardrails do not scrub them.
- Extension/skill discovery is disabled, but a malicious OMP profile/config on
  the host is outside Worca's control.
- Network is restricted only by removing the `web_search`/`web_fetch` tools in
  `strict`; OMP (or a model running shell in `normal`) can still reach the
  network.

Use OS/container-level isolation when a real security boundary is required.

## Verification

- `packages/engines/src/__tests__/guardrails.test.ts`: the compile matrix,
  precedence, approval policy, config overlays and exclusion of unavailable
  RPC tools (`find` and `ask`) from `normal`/`strict`.
- `apps/server/src/__tests__/omp-run-config.test.ts`: environment config,
  per-run precedence and access to the artifact store.
- `apps/server/src/__tests__/runs-guardrails.test.ts`: create/GET/list DTOs
  carry the selected mode; an unknown value returns 400.
- `apps/cli/src/__tests__/commands-run.test.ts`: the flag maps to the create
  body; an invalid value is exit 2 with no request.
- `apps/web/src/modules/runs/__tests__/new-run-view.test.tsx`: the selector
  sends the chosen mode.
No real `omp` binary is executed by these automated tests. A manual smoke with
OMP 18.16.0 started both `normal` and `strict` using the compiled adapter argv
and received a successful RPC `get_state` response. It sent no prompt and made
no model inference request; a full workflow run remains a separate check.
