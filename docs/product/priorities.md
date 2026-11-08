# Priorities — Epic 3–6 to the first usable milestone

This is the product ordering of `docs/plan/TICKETS.md` (Epics 3–6), with the rationale,
the risks, the non-goals, and seven proposed atomic tickets for the gaps the product spec
(`runs-experience.md`, `cli-journey.md`) depends on.

The plan already orders by dependency. This document orders by **user value unlocked per
unit of work**, so a slice that a person can actually use exists as early as possible.

## 1. Milestone M1 — definition and exit criteria

**M1: one developer, one machine, mock engine only.** From either surface a person can
start a run, watch it reach a terminal status, see it in a list and open it again; cancel is
the web action in M1 (the CLI `worca stop` verb lands with the rest of T4.2 after M1 — gap
G-CLI-13). The web client and the CLI read the same API and never disagree.

M1 exit criteria (all demonstrable on `main` in one demo script):

1. `pnpm -s dev` (or the documented start command) serves the API; `worca run --prompt`
   creates a run, the mock executor moves it `waiting → starting → working → done`, the
   CLI exits `0`, and `GET /api/runs/:id` reports `done`.
2. `/runs` lists the run with the same id and status; `/runs/:id` shows status and the
   three bookends; `/runs/new` creates a run that appears in the list.
3. Cancel from the web detail page returns `200` + the authoritative `RunDto` (D2) and a
   second cancel on a settled run answers `409`; a failed run can be retried as a new run.
   The detail page polls at 3 s while visible (D3). CLI cancel (`worca stop`) is **not**
   an M1 exit criterion.
4. `worca runs list/show` read the run (`--api-url`/`WORCA_API_URL`, no
   auto-start; unknown id exits `1`, usage errors `2`; the printed id is the full id
   `show` accepts); `worca graph validate` gates a workflow file in CI; `--json` shapes and
   exit codes match `cli-journey.md`. `--mock` is honoured by the mock executor or rejected
   with the typed `422` — never silently ignored (D5).
5. `docs/product/definition-of-done.md` is satisfied per ticket (states, a11y, tests,
   docs, no invented fields).
6. **Not required for M1:** real engines, guardrails, workflow editor, chat, settings,
   schedules, projects UI, live sockets.

### Decisions frozen for M1 (Lead, 2026-11-08)

Binding for every M1 ticket; changing one is a contract change. Full text and where each
is encoded: `runs-experience.md` §8 and `cli-journey.md` §8.

| id | decision |
|---|---|
| D1 | M1 stays on today's `RunDto` (prompt + status + bookends); title/project/engine/cost growth deferred (T3.2/T3.9 follow-ups) |
| D2 | `POST /api/runs/:id/cancel` → `200` + `RunDto`; illegal transition → `409 CONFLICT` (`RunTransitionError`); never `204` |
| D3 | M1 polls (3 s visible, backoff/pause hidden); WS/events deferred, not an M1 gate |
| D4 | Event persistence is not M1; the detail shows the three bookends; T3.9 is the follow-up |
| D5 | `CreateRunInput.mock` never silently ignored: T5.1 executor honours it; until then the API answers a typed `422` and creates nothing |
| D-CLI-1 | unknown run id → exit `1`; usage/flag errors → `2` |
| D-CLI-2 | no server auto-start in M1; `--api-url`/`WORCA_API_URL`, unreachable → exit `1` + actionable message |
| D-CLI-3 | foreground-only `worca run`; `--detach` later |

## 2. Ordered backlog (waves)

Ordering rule: a wave starts when its hard dependencies are merged. Items inside a wave
are independent **except where a ticket's Deps name another item of the same wave** — those
are same-wave chains, listed in dependency order (`T6.2a → T6.2b → T6.3a`,
`T4.2 → T4.3`), so start the chain at its head and let the next item begin when the
predecessor merges rather than waiting for the whole wave. "Why now" is the product reason,
not a restated dependency. Dependencies already merged on `main` (T1.8, T1.9, T2.1, T2.5)
are not repeated as wave rows. **Waves 0–3 deliver M1; Waves 4–5 are the ordered
follow-ups** that keep the same value-first logic after the milestone (they are not part of
its exit criteria).

### Wave 0 — already in flight (do not re-plan, keep unblocked)

| ID | What | Why now | Note |
|---|---|---|---|
| T3.1 | API foundation (identity, request-id, logging) | every later endpoint inherits correlation/logging; the CLI and tests need a stable error/log surface | in review; M1 needs it merged before T3.2 |
| T6.1 | React/Vite shell + tokens + design system | first visible surface; unblocks all UI tickets | in progress; **recommend decoupling from T3.6** (the web decodes contracts directly, no generated client needed for M1) |
| T2.2 | projects schema/repository | parallel DB work, not M1-blocking | keep moving, do not pull forward |

### Wave 1 — make the loop real (API + executor + CLI skeleton)

| ID | What | Why now | Deps | Size |
|---|---|---|---|---|
| **T5.1** | engine adapter interface + deterministic mock; **the mock executor honours `CreateRunInput.mock`** (D5) | **the missing half of the walking skeleton**: without an executor every created run stays `waiting`, so R1/R2/R5 cannot be demonstrated at all | T1.9 | M |
| **T3.2** | runs endpoints: create/get/list/cancel (`200`+`RunDto`; `409` on an illegal transition, D2), 404, **typed `422` for an unsupported `mock` until T5.1 lands (D5)** | the only write surface the product has; unblocks UI list/detail, CLI, and the demo | T3.1, T2.1 | M |
| **T4.1** | CLI skeleton (`effect/cli`): `--version`, `help`, exit `0/1/2`, stderr convention | cheap and independent; freezes the contract T4.2/T4.3 build on | T1.8 | S |

Exit of Wave 1: `POST /api/runs` → mock execution → `GET /api/runs/:id` shows `done`;
`worca --version` works; `pnpm verify` green.

### Wave 2 — first usable web surfaces (split T6.2/T6.3 so each PR is reviewable)

| ID | What | Why now | Deps | Size |
|---|---|---|---|---|
| **T6.2a** | Runs list page (`/runs`): rows, statuses, loading/empty/error, keyboard/list-keys, polling | first thing a person sees and the cheapest proof the API contract is usable | T6.1, T3.2 | M |
| **T6.2b** | Run detail page (`/runs/:id`): header, status, bookend timestamps, cancel, retry, 404 state | completes R1/R4/R5/R6 for the web | T6.2a, T3.2 | M |
| **T6.3a** | New run form (prompt + mock only) | closes the loop; the rest of T6.3 (workflow/engine/guardrails) waits for its contracts | T6.2b, T3.2 | S |

Exit of Wave 2: M1 web demo (create → list → detail → cancel/retry) works from the UI.

### Wave 3 — CLI usable + graph gate

| ID | What | Why now | Deps | Size |
|---|---|---|---|---|
| **T4.2** | `worca runs list/show` (M1 scope of the T4.2 umbrella: runs + `--json`) | R7 for reading; reuses the API the UI already proved | T4.1, T3.2 | S–M |
| **T4.3** | `worca run` (mock, foreground) | R1 in the terminal; the second surface of the same loop | T4.2, T3.2, T5.1 | M |
| **T4.7** | `worca graph validate` (new command, offline validator) | the only pre-flight safety net; cheap because the validator already exists (V1–V31) | T4.1 | S |

Exit of Wave 3: M1 CLI demo; CI can gate a workflow then start a mock run.

### Wave 4 — observation, depth, and trust

| ID | What | Why now | Deps | Size |
|---|---|---|---|---|
| **T3.8** | runs list query contract: `status`, `limit`, `cursor` | removes client-side filtering and the "fetch everything" cliff; makes the list honest at scale and gives CLI `--status` a server contract | T3.2 | S |
| **T3.5** | WS live-events contract + replay tests; web swaps polling for events | R2/R3 live observation; enables progress/logs later | T3.2 | M |
| **T6.8** | runs-surface a11y/keyboard acceptance suite (Playwright + RTL) | makes the DoD a gate rather than a review opinion; cheap once the pages exist | T6.2a/b | S |
| **T4.5** | CLI golden tests: stdout JSON, exit codes, side effects | freezes `cli-journey.md`; prerequisite for parity | T4.3, T4.7 | M |
| **T3.9** | persisted lifecycle events + `GET /api/runs/:id/events` | timeline/steps (R3 depth); needs the event-persistence decision | T3.2 | M |

Exit of Wave 4: live updates, a11y gates, and a CLI contract test suite.

### Wave 5 — expansion (after M1; keep in the plan, not in the milestone)

T3.3 projects endpoints, T3.4 workflows CRUD/validate, T3.6 OpenAPI + client, T6.3 full New
run (workflow/engine/guardrails), T6.6 settings, T4.4 schedules, T4.6 CLI parity corpus,
T3.7 HTTP parity, T6.4 workflow editor, T6.5 chat, T6.7 visual parity, T5.2–T5.4 real
engines/guardrails, and **T3.10** — run control endpoints `pause`/`resume`/`answer` (the
rest of R4; needs T5.1's executor and an ask contract, so it is post-M1 and not one of the
seven proposed tickets). The **rest of the T4.2 umbrella** (`worca logs`, `worca stop`,
`pause`, `resume`; gaps G-CLI-9/G-CLI-13) is post-M1 and lands in Wave 5 after the T3.10
control endpoints. Also candidate **T4.8** (CLI server lifecycle: discovery/status/start
hint) — it owns G-CLI-1/G-CLI-2, is outside M1, and is to be evaluated in the follow-up
docs PR together with the seven proposals.

## 3. Why this order (the short version)

1. **The executor (T5.1) is the real blocker, not the API.** A run that can never leave
   `waiting` makes every screen and command a mock-up; T5.1 is small (adapter + mock) and
   has no dependency on the HTTP layer, so it should start now, in parallel with T3.2.
2. **T3.2 is the single highest-leverage API ticket.** Every user-visible path (web list,
   web detail, CLI run/list/show, the demo) is a thin client of four endpoints. It also
   resolves G10 (`mock` decoded but ignored) — a contract lie that would surface as a
   broken New run toggle on day one.
3. **Split T6.2 and T6.3.** Both are multi-day tickets that mix two screens; splitting
   into `a`/`b` gives reviewable PRs and lets the list land before the detail exists
   (the list is useful alone).
4. **The CLI skeleton and `graph validate` are cheap and unblock CI usage.** They also
   force the exit-code/JSON decisions early, before commands accumulate divergent
   behaviour.
5. **List query (T3.8) before live updates (T3.5).** Filtering/pagination is a
   correctness/scale issue with a small contract; WebSocket is a UX upgrade with a new
   event catalog (an unknown in CONTRACTS.md). M1 is honest with polling.
6. **A11y/tests (T6.8, T4.5) before parity corpora.** Parity against a legacy UI is
   meaningless if the new surface has no acceptance baseline of its own.

## 4. Proposed atomic tickets

Format follows `docs/plan/TICKETS.md` (Scope / Acceptance criteria / Evidence / Deps /
write scope). IDs are proposals for the Lead/architect to approve; they are **not** added
to TICKETS.md yet because several open tickets currently edit that file (write-scope
collision). **The seven proposals are exactly:** T3.8, T3.9, T4.7, T6.2a, T6.2b, T6.3a,
T6.8 (three of them — T3.8/T3.9/T6.8 — land in Wave 4, i.e. **after** M1). `T3.10`
(pause/resume/answer) is named only as a post-M1 follow-up in Wave 5 — it is **not** one of
the seven proposals. `T6.2a/b` and `T6.3a` are splits of the existing T6.2/T6.3 rows and should
replace them (or be linked as sub-rows) on approval.

### T3.8 — Runs list query contract (`status`, `limit`, `cursor`)

**Scope:** `packages/contracts/src/run.ts` (`RunListQuery`), `apps/server/src/api/runs.ts`
+ handler, `packages/db/src/runs-repository.ts`, tests, `docs/api/*`.

**Acceptance criteria**

- [ ] `GET /api/runs?status=<s>&limit=<n>&cursor=<c>` decodes a validated query; an
  invalid status/limit answers `400 BAD_REQUEST` with the envelope; unknown query keys are
  refused (no silent ignore).
- [ ] `status` accepts exactly the nine `RUN_STATUSES`; ordering stays `created_at DESC,
  id DESC`; `limit` is 1–200; `cursor` is opaque and stable (no offset drift on insert).
- [ ] A request **without** query parameters keeps today's response shape and content
  (the M1 clients keep working); the paged shape is opted into by sending `limit`/`cursor`.
- [ ] Response shape is additive: `{ items: RunDto[], nextCursor: string | null }` or an
  equivalent documented shape; `GET /api/runs` keeps returning an array only if the
  contract decision says so — the decision is recorded in the ticket before code.
- [ ] Repository has a single SQL path for both in-memory and PGlite tests; index
  `runs_status_created_at_idx` is used (no new index unless justified).
- [ ] The CLI (T4.2) and web list consume the same contract in a follow-up; this ticket
  does not change either surface.

**Evidence:** repository + API tests (filter/sort/pagination/empty/400), PGlite test,
`docs/api` query doc, `pnpm verify` green, review-change, Sych verdict.

**Deps / write scope:** Deps T3.2. Scope `packages/contracts/src/run.ts`,
`packages/db/src/runs-repository.ts`, `apps/server/src/api/runs.ts`, `apps/server/src/handlers.ts`,
`apps/server/src/__tests__/*`, `docs/api/*`.

### T3.9 — Persisted lifecycle events + `GET /api/runs/:id/events`

**Scope:** a decision doc + the next free migration (run_id, at, event, from_status,
to_status, payload jsonb), repository, `GET /api/runs/:id/events`, tests, docs.

**Acceptance criteria**

- [ ] Backend decision recorded first: persist lifecycle events (domain `RunEvent` +
  bookends) as they happen, or derive the timeline from `runs` only (rejecting this
  ticket). No schema is invented before the decision.
- [ ] If persisted: `transitionRun` writes one event row per accepted transition in the
  same transaction as the run update; a refused transition writes nothing; events are
  ordered by `(at, id)` and immutable.
- [ ] `GET /api/runs/:id/events` returns ordered events, `404` for an unknown run, and is
  covered by a replay test that drives a run through every transition.
- [ ] Retention/pagination rule stated (M1: return all events for one run; cap documented).

**Evidence:** migration fresh+upgrade tests, transition/replay tests, API tests,
`docs/db/run-events-schema.md`, `pnpm verify`, review-change, Sych.

**Deps / write scope:** Deps T3.2. Scope `packages/contracts/src/run.ts`, `packages/db/*`,
`apps/server/src/*`, `docs/db/*`, `docs/domain/run-lifecycle.md` (link only).

### T4.7 — `worca graph validate`

**Scope:** `apps/cli/src/commands/graph.ts`, agent/script metadata loader (ports),
tests, `docs/api`/CLI docs.

**Acceptance criteria**

- [ ] `worca graph validate <file|-> [--agents <dir>] [--scripts <dir>] [--json]` decodes
  `GraphTemplateSchema`, resolves ports from agent/script metadata, runs the domain
  `validateGraph`, and exits `0`/`1`/`2` as specified in `docs/product/cli-journey.md` §6.
- [ ] `--json` output deep-equals `validateGraph(...)` (`{ ok, errors, warnings }`,
  `Issue` keys unchanged); warnings never change the exit code.
- [ ] No network I/O; malformed JSON/decode failure exits `2` naming the first violation.
- [ ] Unresolved ports (no `--agents`/`--scripts`) produce the validator's V4 issues — the
  command never reports `ok` for a graph it could not check.
- [ ] Golden tests for: clean fixture, V20 fixture, malformed JSON, unresolved ports,
  warning-only.

**Evidence:** unit + CLI golden tests, fixture list, `pnpm verify`, review-change, Sych.

**Deps / write scope:** Deps T4.1. Scope `apps/cli/src/commands/graph.ts`,
`apps/cli/src/metadata/*`, `apps/cli/src/__tests__/*`, `docs/cli/*`.

### T6.2a — Runs list page

**Scope:** `apps/web/src/pages/runs/*`, a `modules/runs` query module (one HTTP client),
styles/tokens only, RTL tests.

**Acceptance criteria**

- [ ] `GET /api/runs` renders rows per `runs-experience.md` S1-1…S1-4 (status word + non
  colour mark, prompt first line, time, newest-first, no client re-sort).
- [ ] Loading/empty/error/partial states per S1-5…S1-8, each asserted in a test.
- [ ] Keyboard: list is one Tab stop with roving focus (↑/↓/J/K, Enter opens), `N` links
  to `/runs/new` (the route is T6.3a's), focus-visible present (S1-10…S1-13).
- [ ] Applicable a11y criteria from `runs-experience.md` §6.3 (A11Y-1…A11Y-9) are met for
  this page; T6.8 only verifies them.
- [ ] Polling while a visible run is live (documented interval, stops at terminal, never
  moves focus/scroll) is implemented and tested with fake timers (S1-9).
- [ ] No field beyond `RunDto` is rendered; no guessed project/engine/title data (G1–G4).

**Evidence:** RTL tests for all states + keyboard; screenshot in PR; `pnpm verify`, web
typecheck/lint/build, review-change, Sych.

**Deps / write scope:** Deps T6.1, T3.2. Scope `apps/web/src/pages/runs/**`,
`apps/web/src/modules/runs/**`, `apps/web/src/common/ui/**` (shared primitives only).

### T6.2b — Run detail page

**Scope:** `apps/web/src/pages/runs/**` (the detail route lives under the runs page
directory, e.g. `pages/runs/[id]`), confirm dialog primitive, RTL tests.

**Acceptance criteria**

- [ ] Header + body per S2-1…S2-5 (status word, prompt, bookends present/absent, duration
  derivation, copy id, document title, prompt as text).
- [ ] Cancel per S2-6…S2-8 against `POST /api/runs/:id/cancel`: confirm dialog (Esc/focus),
  success → refreshed `cancelled`, `409` → notice + refetch, `404` → not-found state,
  network error → retryable and never stuck disabled.
- [ ] Retry per S2-9: creates a new run with the same prompt and navigates to it; the old
  run is unchanged. Disabled in-flight.
- [ ] Not-found/loading/polling/terminal-transition states per S2-11…S2-15; polling at
  3 s visible / backoff hidden (D3) stops at terminal and never resets focus/scroll or an
  open dialog.
- [ ] Applicable a11y criteria from `runs-experience.md` §6.3 (A11Y-1…A11Y-9) are met for
  this page; T6.8 only verifies them.
- [ ] No field beyond `RunDto` is rendered; tabs/logs/artifacts are absent, not stubbed.

**Evidence:** RTL tests for actions + states; one happy-path API integration test;
screenshot; `pnpm verify`, review-change, Sych.

**Deps / write scope:** Deps T6.2a, T3.2. Scope `apps/web/src/pages/runs/**`,
`apps/web/src/modules/runs/**`, `apps/web/src/common/ui/**`.

### T6.3a — Minimal New run form (prompt + mock)

**Scope:** `apps/web/src/pages/runs/new/*`, form validation, RTL tests.

**Acceptance criteria**

- [ ] Form per S3-1…S3-7: required prompt (`NonEmptyString` after trim, no invented max),
  submit busy state, success → `/runs/:id`, `400` inline message, network error keeps
  input, Cancel returns to `/runs`, prompt never injected as HTML.
- [ ] The mock control is rendered only if `CreateRunInput.mock` is honoured by T3.2 (G10);
  otherwise the form sends `{ prompt }` only and the ticket records the deviation.
- [ ] Workflow/engine/guardrails controls are not rendered (their contracts do not exist).

**Evidence:** RTL tests for validation/success/400/network; API contract test asserting the
POST body; screenshot; `pnpm verify`, review-change, Sych.

**Deps / write scope:** Deps T6.2b, T3.2 (success navigates to `/runs/:id`). Scope
`apps/web/src/pages/runs/**`, `apps/web/src/modules/runs/**`.

### T6.8 — Runs surfaces accessibility & keyboard acceptance suite

**Scope:** `e2e/web/runs-a11y.spec.ts` (Playwright) + RTL helpers, no product code.

**Acceptance criteria**

- [ ] Automated checks for `runs-experience.md` A11Y-1…A11Y-9 on `/runs`, `/runs/:id`,
  `/runs/new`: one `main`/`h1`, accessible names, focus-visible, live-region announcement
  on status change, contrast assertions for the status palette, 320px/200% reflow, no
  keyboard traps.
- [ ] A keyboard-only Playwright flow: list → open run → cancel (confirm with keyboard) →
  back to list, with no pointer events.
- [ ] The suite fails the web CI job; it is the machine gate behind the DoD a11y checklist.
  A failure belongs to the owning UI ticket (T6.2a/T6.2b/T6.3a) — T6.8 does not change
  product code, so it opens a bug/blocked note instead of editing the page.

**Evidence:** Playwright run in CI, trace on failure, `docs/product/definition-of-done.md`
updated with the gate (in this ticket's write scope), review-change, Sych.

**Deps / write scope:** Deps T6.2a/b, T6.3a. Scope `e2e/web/*`, `apps/web` test helpers,
`docs/product/definition-of-done.md`.

## 5. Risks

| # | risk | impact | mitigation |
|---|---|---|---|
| 1 | **No executor** (T5.1 not started) — every run stays `waiting` | M1 cannot be demonstrated; screens look broken; T3.2's `cancel` mostly untestable | start T5.1 in Wave 1, before UI; treat "run reaches done" as the walking-skeleton acceptance |
| 2 | **`CreateRunInput.mock` is decoded but ignored** (G10) | the New run toggle lies; mock runs may never be selectable; contract drift | frozen D5: T5.1's executor honours `mock`; until then T3.2 answers the typed `422` and creates nothing. Removing the field is a **contract change** (needs its own decision), not a T3.2 acceptance option; T6.3a renders the control only once the round-trip is real |
| 3 | **Contract narrower than the legacy UX** (title/project/engine/cost/logs) | web/CLI feel emptier than the legacy product; risk of UI inventing data | explicit gap table in `runs-experience.md`; additive `RunDto` changes only; no fake fields in tickets |
| 4 | **CLI loses local-first** (legacy read the store with no server) | adoption/script breakage; CI needs a running server | D-CLI-2 frozen: `--api-url`/`WORCA_API_URL` + actionable failure for M1; server lifecycle is **candidate T4.8** (outside M1, follow-up docs PR — not a Wave 5 row); T4.6 parity corpus records the break |
| 5 | **Exit-code drift** (`show` 404 = 1 vs legacy 2; parked = 3) | CI/scripts silently misclassify failures | D-CLI-1 is frozen; T4.5 golden tests pin the table before T4.6 parity |
| 6 | **Polling** (no WS in M1) | stale UI or load; live updates feel wrong | bounded interval, stop at terminal, no focus/scroll reset; T3.5 next increment |
| 7 | **Parallel tickets churn the same contracts** (T3.1/T6.1/T4.x) | merge conflicts, duplicated types, drift | contracts-first ordering; `RunDto` changes additive and reviewed; TICKETS write-scope discipline |
| 8 | **A11y debt compounds** | expensive retrofit; DoD unenforceable | T6.8 machine gate + DoD checklist from the first UI PR |
| 9 | **Design spec > M1 data** (design docs promise richer screens) | design/implementation mismatch | M1 renders only contract fields; tokens adopted now, Rail components later |
| 10 | **Parity deferred** (T3.7/T4.6/T6.7 late) | cutover surprises | not a M1 gate, but every divergence (Ctrl-C, 404 exit, local-first) is recorded now for the corpus |
| 11 | **Single-writer PGlite / no auth** | hosted/multi-user assumptions leak into M1 design | keep M1 local-first; no auth surface until its ticket |

## 6. Non-goals for M1 (explicit)

- Real engines (Claude/Codex/Copilot/Cursor), guardrails compiler, model routing/costs.
- Workflow editor/canvas (T6.4), chat (T6.5), settings (T6.6), schedules (T4.4).
- Projects/workspaces UI and `--project` (delivered later by T2.2/T3.3, outside M1); run
  tags/labels/groups.
- Artifacts/diff viewer, run logs pane, ask/answer surface, sessions.
- Plugins/marketplace/host API (the brief's decision `c` keeps them out of v1).
- Auth, instance tokens, hosted mode, multi-user, LAN access.
- Legacy SQLite data migration (decision: clean start) and full CLI/API/UI parity
  corpora (T4.6/T3.7/T6.7 — post-M1, pre-cutover).
- OpenAPI client generation (T3.6) — the web decodes contracts directly in M1.
- Dark-mode polish, mobile-specific layouts, internationalisation beyond English UI copy.
- Stryker mutation testing, visual-regression baselines beyond the a11y/E2E gate.

## 7. Sequencing summary

```
Wave 0: T3.1*  T6.1*  T2.2*                (* already in flight)
Wave 1: T5.1 ─┬─ T3.2 ── T4.1             (loop becomes real)
Wave 2: T6.2a ── T6.2b ── T6.3a           (web M1)
Wave 3: T4.2 ── T4.3 ; T4.7               (CLI M1 + graph gate)
Wave 4: T3.8 ; T3.5 ; T6.8 ; T4.5 ; T3.9  (scale, live, gates, timeline)
Wave 5: T3.3 T3.4 T3.6 T6.3 T6.6 T4.4 T4.6 T3.7 T6.4 T6.5 T6.7 T5.2+
```

Hard rules: (1) no UI ticket starts before its endpoint is merged with green tests;
(2) no parity/visual ticket is pulled into M1; (3) any contract change needed by a
product ticket is a separate, visible decision in that ticket, not an implicit edit.
