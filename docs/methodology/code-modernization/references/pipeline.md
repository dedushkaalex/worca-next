# Pipeline — step contracts

Adapted from the upstream `code-modernization` commands (Apache-2.0). Each step
writes one artifact and ends by naming the next step.

## 0. Intent

Ask the user, then write `INTENT.md`:

- What to do: understand only / uplift / transform / reimagine.
- What must stay true (behavior, data, contracts, quirks included?).
- What may change (internal design, wording, layout, performance).
- Out of scope.
- Baseline: commit/tag/date of the legacy version being modernized.

Every later step reads `INTENT.md` first. Never ask the same thing twice.

## 1. Preflight

Write `PREFLIGHT.md`, always leading with **Answers** (the five human
questions, verbatim) and the **scope-boundary** finding. Run every check even
after one fails.

Checks:

1. Stack fingerprint (languages, build system, manifests, deployment/config).
2. Analysis tooling: `scc`/`cloc`, `python3` ≥3.8, `lizard`; record what
   degrades without them and the platform install line.
3. Build toolchain proven on this code, escalating: read CI/build config first,
   then syntax-compile one file, then build one small project. Prove the
   **target** stack with a throwaway project in a temp dir (restore, build, run
   one passing test, delete).
4. Source completeness: referenced-but-missing includes, deployment
   descriptors, DDL/schemas, binary-only artifacts.
5. Optional context: telemetry/APM, git history.
6. Scope boundary: is this the whole system or a slice? Report outbound
   dependencies and the inbound blast radius (external consumers).
7. Is the source protected from edits? Report status only; never edit settings.

Verdict per command: Ready / Ready-with-gaps / Not ready. Name the single most
important fix first, then the next step.

## 2. Assess

`ASSESSMENT.md`: inventory (files, LOC, languages, test count, docs), complexity
and debt, security posture, size index, and a **recommended pattern** (uplift /
transform / reimagine / rehost / replace) with reasons. `--portfolio <parent>`
ranks many systems on one page.

## 3. Map

`TOPOLOGY.json` + `TOPOLOGY.md`: dependency graph, entry points, data flow,
business flows, external services, and the code-to-storage join. Use AST/regex
tooling where possible; mark every uncertain edge as heuristic. The map is the
basis for module order and for the brief's phases.

## 4. Extract rules

`BUSINESS_RULES.md`: one card per business decision, not per branch:

```
### RULE-NNN: <name>
- Priority: P0 | P1 | P2
- Source: <file:line>
- Given: …
- When: …
- Then: …
- Evidence: <why this is a rule, not an implementation detail>
```

Every card cites `file:line` and is re-derived by a second agent; disagreements
are listed, not averaged. P0 = would defeat the system's purpose or be costly
or irreversible if wrong.

## 4b. Review (human)

A person confirms or corrects the rules that look wrong. Answers reach the brief
and the build. With many rules, review one card at a time in priority order
(P0 first). Never mark a card reviewed yourself.

## 5. Brief (human approval gate)

`MODERNIZATION_BRIEF.md`: target stack, module order, phases with exit criteria,
parity strategy, risks, rollback, and the open questions a person must answer.
**Nothing is built before its approval block is signed.** Edits by the approver
steer execution.

## 6. Build

- **transform** — new technology, one module at a time, old system stays
  running. Per module: pin old behavior with characterization tests, rewrite
  idiomatically, prove with old-vs-new comparison.
- **uplift** — same technology, newer version: a `DELTA_CATALOG.md` of the
  breaking changes this code actually hits, one pilot unit, then batches.
  Baseline test results must be measured and saved (`BASELINE.md`).
- **reimagine** — new architecture: spec mined from code, reviewed architecture,
  services scaffolded with executable acceptance tests.

A rewrite in place of the whole product also needs: frozen baseline tag,
contract extraction, and a parity harness for CLI/API/file formats.

## 7. Verify (fresh context)

Run in a fresh subagent (not a fork — it must not inherit the builder's
assumptions). Re-do the work, do not trust the builder's notes: clean build
output, run the full suite, keep XML/logs, run the canary, run the
old-vs-new comparison on development cases and on ≥10 fresh inputs, check the
legacy is untouched. Then compute the verdict with a script.

## 8. Harden

Security scan of the **legacy** system, confirmed findings only, and a patch a
person applies. Keep credential-removal hunks in a separate gitignored patch.

## Status

Read which artifacts exist and report per-system progress plus the exact next
step. A stopped long run resumes from its artifacts, never from a re-derived
guess.
