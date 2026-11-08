# Definition of Done — product tickets

The repository-wide gates are already in `docs/plan/TICKETS.md` (green `pnpm verify`,
tests, docs, two-axis review, Sych). This file adds the **product** bar: what a ticket
must prove before it counts as usable, and what evidence the PR must carry so the Lead can
verify it without re-running the product.

A ticket is done when every applicable item below is true **and** its PR contains the
evidence. "Not applicable" is a written sentence in the PR, never a silent omission.

The M1 decisions frozen in `runs-experience.md` §8 and `cli-journey.md` §8 (D1–D5,
D-CLI-1…4) are binding: a ticket that wants a different answer is a contract-change ticket,
not an implementation choice.

## 1. Functional bar (always)

- [ ] **DoD-1 — Acceptance criteria are traceable.** Each acceptance criterion from the
  ticket (and from `docs/product/runs-experience.md` / `cli-journey.md` when the ticket is
  listed in their traceability tables) is checked off in the PR with one line of evidence:
  a test name, a screenshot, a command transcript, or a golden file.
- [ ] **DoD-2 — Behaviour is tested at the user boundary.** API tickets test the HTTP
  request/response (status, body, headers, envelope); CLI tickets assert stdout, stderr,
  exit code and side effects; UI tickets assert the rendered state and the interaction, not
  implementation internals.
- [ ] **DoD-3 — No invented contract.** Every field the surface renders/serialises exists in
  `packages/contracts` (or the ticket adds it deliberately, with a contract change and a
  decision note). Gaps are listed, not filled with placeholder data.
- [ ] **DoD-4 — States are real.** For every new screen or command, the empty, loading,
  error and partial/stale states exist and are each covered by a test where the surface has
  them (`runs-experience.md` §6.2 matrix; CLI error/exit table in `cli-journey.md` §2.2).
- [ ] **DoD-5 — Error path is the contract's error path.** The unified envelope
  (`{ error, message?, code? }`) is decoded and handled per code where the product spec
  says behaviour differs (`404` → not-found state, `409` → refetch + notice, `400` →
  inline); no raw status text, stack or internal detail reaches the person.
- [ ] **DoD-6 — Regression is guarded.** A bug fix reproduces the failure in a test first;
  a new behaviour has at least one negative case (what must *not* appear/execute).

## 2. Interaction and accessibility bar (UI tickets)

- [ ] **A1 — Keyboard complete.** Every action is reachable and operable by keyboard
  (Tab order, list-keys/roving focus where specified, Enter/Space, Esc for dialogs);
  focus-visible is present; focus is managed on navigation/dialog close.
- [ ] **A2 — Screen-reader sane.** One `main` landmark, one `h1`, correct heading order,
  accessible names on every control, status changes announced once via a polite live
  region, no colour-only state (the status word is text plus a non-colour mark).
- [ ] **A3 — Contrast and zoom.** Text ≥ 4.5:1, large text ≥ 3:1, UI marks ≥ 3:1 using the
  design tokens; 200% zoom and 320px reflow do not clip or scroll horizontally.
- [ ] **A4 — Motion respects the preference.** `prefers-reduced-motion` removes
  non-essential animation; nothing moves without a state change.
- [ ] **A5 — The a11y gate runs.** The ticket's flows are covered by the automated
  a11y/keyboard suite (T6.8 for the runs surfaces) or have an explicit follow-up ticket and
  a manual evidence line if the suite does not exist yet.

## 3. CLI bar (CLI tickets)

- [ ] **C1 — Contract table verified.** Exit codes (`0/1/2/3`, plus `130`/`143` when
  relevant), stdout/stderr split, `--json` shape and `--flag value`/`--flag=value`
  parity are asserted by tests, not only by reading the code.
- [ ] **C2 — JSON is stable.** `--json` stdout is exactly one JSON document of the
  documented shape (optional fields omitted, timestamps untouched, no ANSI); a golden
  test pins it.
- [ ] **C3 — Human output is plain-text safe.** No colour when not a TTY / `NO_COLOR` /
  `TERM=dumb`; alignment does not depend on colour codes; unknown flags fail with exit `2`
  and a message naming them.
- [ ] **C4 — Unsupported is honest.** Commands/flags that need a later ticket fail with
  exit `2` and a message naming the gap; they never silently succeed or no-op.
- [ ] **C5 — Documented divergence.** Any difference from the legacy CLI behaviour
  (exit code, wording semantics, Ctrl-C handling, local-first reads) is listed in the PR
  and in `cli-journey.md` gaps for the parity corpus.

## 4. Documentation bar

- [ ] **DOC1 — Behaviour docs updated in the same PR:** the ticket row/status in
  `docs/plan/TICKETS.md`, the relevant `docs/product/*` criterion (if it changed), and the
  API/CLI/db doc for the surface (`docs/api/*`, `docs/cli/*`, `docs/db/*`, `docs/design/*`).
- [ ] **DOC2 — Decisions recorded.** A contract/behaviour decision made while
  implementing is written where the next person looks (the ticket, the doc section, or an
  ADR), not only in the PR thread.
- [ ] **DOC3 — Gaps stay visible.** A deliberately deferred capability is added to the
  product gap table with its owner ticket; it is not left as a TODO in code alone. A gap
  with no ticket on `main` yet must name a **candidate ticket** and the follow-up docs PR
  that will insert it (never `T4.x`/`T7.x` placeholders).

## 5. Review and merge bar (process: R1–R4 unchanged from AGENTS.md; R5 is new in this file)

- [ ] **R1** `pnpm verify` green on the final head; `pnpm check:file` run on touched files.
- [ ] **R2** `review-change` two-axis review (Standards + Spec) run by the ticket owner;
  findings fixed or explained in the PR (never merged into one verdict).
- [ ] **R3** Sych verdict on the final head, reported with any open gaps; CI green.
- [ ] **R4** Ticket id, evidence, Sych verdict and gaps in the PR description; no
  scope creep beyond the ticket.
- [ ] **R5** Product criteria from this file are referenced in the PR (a short
  "DoD" section with the checkboxes that apply).

## 6. Type-specific quick lists

**API ticket** — request/response contract test, 400/404/409 paths per spec, repository
test on PGlite (and Postgres when the ticket touches the shared suite), migration
fresh+upgrade test if schema changed, `docs/api` update.

**CLI ticket** — golden stdout/stderr/exit tests, `--json` shape pinned, unsupported-flag
honesty, `cli-journey.md` update if the surface is new, no new dependencies without a
reason.

**UI ticket** — RTL tests for states + interaction, keyboard flow, a11y checks, no field
outside the contract, screenshot in the PR, no fetch outside the HTTP module, design tokens
(no ad-hoc hex), DoD §1–2.

**Docs-only ticket** — traceability to contracts and tickets checked, every gap has an
owner ticket, links valid, no duplicate source of truth (one home per rule), no invented
capability.

## 7. Not-done signals (reject the ticket)

- Acceptance criteria "covered" by a code read or a manual smoke test without a test or a
  recorded transcript.
- A rendered value that is not in the contract (guessed project, engine, title, cost).
- A loading/empty/error state that exists only as an unreachable branch.
- Colour-only status, missing focus-visible, or a keyboard trap in a new flow.
- A CLI flag that is accepted and ignored, or an exit code that is not in the table.
- A "temporary" TODO in code with no gap entry and no owner ticket.
- Two sources of truth for the same rule (contract vs local copy).
- A PR whose description claims a Sych/review verdict that the final head does not have.
