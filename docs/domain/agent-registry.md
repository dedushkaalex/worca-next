# Agent registry v0 + flow ports (T5.5b)

The first executable slice of the M2 workflow executor: a server-side registry of
**agent** and **script** definitions, the shared **flow-port** table, and the
`portsFn` seam that makes the existing graph validator (`validateGraph`, V1–V31)
run its port-dependent rules on the HTTP path. Design context:
`executor-contract.md` §5.1/§7 and T5.5b.

## v0 shape (config/seed, no schema)

There is **no new migration** in this ticket (T5.5a owns persistence/UI). The
registry is an Effect service built from a seed:

| piece | source |
|---|---|
| agent definitions | `WORCA_AGENTS_DIR/<key>.meta.json` (`AgentMeta` v2) + optional `<key>.md` prompt body |
| script definitions | `WORCA_AGENTS_DIR/scripts/<key>.meta.json` (`ScriptMeta` v2) |
| tests/code seeds | `AgentRegistry.layerMemory(seed)` / `fromSeed(seed)` |

- `WORCA_AGENTS_DIR` unset/empty → an **empty registry**. Every keyed node then
  resolves to `{known:false, ported:false}` and fails V4 with a structured 422 —
  the validator never silently passes an unresolvable agent/script.
- Sidecars go through the existing domain normalizers (`normalizeAgentMeta`,
  `normalizeScriptMeta`), so registry ports/rules are exactly the sidecar
  contract; no new port vocabulary.
- A broken/unreadable sidecar, a filename/key mismatch or a duplicate key is a
  typed `AgentRegistryError` naming the path (`fromSeed`/loader), never a throw.
- No network and no filesystem in the pure part: the loader layer is separate
  (`agent-registry-fs.ts`), the service itself is `fromSeed` over normalized
  values. The v0 registry is read-only and listing/lookup is in-memory.

Service API (`@worca-next/execution`):

```
listAgents: Effect<RegistryAgent[]>            findAgent(key): Effect<Option<RegistryAgent>>
listScripts: Effect<RegistryScript[]>          findScript(key): Effect<Option<RegistryScript>>
portsFnFor(nodes): PortsFn                     // the validator/executor seam
```

`RegistryAgent` = `{key, displayName, body, placeable, verdict, runnerType,
inputs, outputs}`; `RegistryScript` = `{key, inputs, outputs, placeable, verdict,
facts}` (script `config`-owned ports folded into inputs/outputs).

## Flow ports (`packages/domain/src/graph/flow-ports.ts`)

ONE shared table for the validator and the future executor prompt/step code
(the CLI's local metadata resolver can be switched to it in a follow-up):

| node | inputs | outputs |
|---|---|---|
| `task` | — | `task` (`md`) |
| `end` | `result` (`md`, required) | — |
| `and` | `in1..inN` (`md`, required), N = valid `config.arity` (2–8) | `out` (`void`, `when: always`) |
| `or` | `in1..inN` (`md`, required) | `out` (`any`, `when: always`) |
| `combine` | `in1..inN` (`md`, required) | `out` (`md`, `when: always`) |

An invalid/missing `config.arity` still resolves two inputs so the wiring rules
(V5/V12) run; V12 reports the invalid arity itself.

**Divergence recorded (not "by eye"):** the T5.5b spec wording simplifies `end`
to an `any` input and all gate outputs to `md`. The legacy oracle frozen in
`packages/parity/scripts/graph-differential-fixtures.mjs` uses
`result: md (required)` and per-kind gate outputs (`and: void`, `or: any`,
`combine: md`). The shared resolver follows the **oracle** so `validateGraph`
stays parity-clean against the baseline; the simplified wording in the spec is
superseded here (parity test: `packages/domain/src/graph/__tests__/flow-ports.test.ts`).

## Validation wiring (behaviour change)

`apps/server/src/application/workflows.ts` gets `portsFnForGraph(registry,
graph)`; the workflow handlers pass it into `createWorkflow`, `updateWorkflow`
and the validate endpoint, so:

- `validateGraph` now receives real ports for `task/end/and/or/combine` **and**
  for every keyed node from the registry;
- unknown agent/script keys become `{known:false}` → **V4** issues in the same
  `issues[]` 422 envelope; V5 (undeclared ports), V12 (gate arity/unwired
  inputs) and the port-typed rules now run server-side;
- `POST /api/workflows/validate` is registry-aware too (200 + `{ok, errors,
  warnings}`);
- with no `WORCA_AGENTS_DIR` configured the registry is empty, so graphs that
  use `agent`/`script` nodes are **422 V4** rather than silently valid. This is
  deliberate M2 preflight behaviour; the plain `task → end` trunk is unaffected.

Server composition provides the filesystem loader (`agentRegistryLayer`) in
`ServerLive`; every HTTP test app provides an in-memory registry (empty by
default, seedable) instead of touching the filesystem.

## Deferred

- **T5.5a**: registry persistence/UI (DB schema, agent editor); v0 stays
  config/seed — repository-backed registry is that ticket.
- **T5.5c**: executor prompt/session construction consumes `RegistryAgent.body`
  + ports; scheduler/preflight M2 feature refusals (script nodes, sessions,
  roleReview, expands/ask) are the executor work.
- CLI `graph validate` still has its own metadata-directory resolver; it can
  switch to `portsFnForNodes`/`flowPorts` once the registry package is a CLI
  dependency (the shared functions are exported for that).
- Registry versioning/hot-reload, per-project agent sets, model/effort defaults
  beyond `AgentMeta` (`runnerType`/verdict are carried; model defaults follow
  the engine config work).

## Tests

- `packages/domain/src/graph/__tests__/flow-ports.test.ts` — oracle parity for
  task/end/gates, arity fallback, keyed-kind `undefined`.
- `packages/execution/src/__tests__/agent-registry.test.ts` — seed loading,
  lookup/unknown/duplicate/mismatch typed errors, ports for agent/script/flow,
  V4/V5/V12 with the registry portsFn.
- `apps/server/src/__tests__/workflows-registry.test.ts` — route 201 for a
  seeded agent graph, structured V4 422 for an unknown key (create + validate),
  parity `inspectGraph(..., portsFn)` == `validateGraph(..., portsFn)`, project
  404 still wins.
