# Runs UI — information architecture

Scope: the two Runs surfaces of the Worca web client — **Runs list** (`/runs`) and **Run detail**
(`/runs/:runId`). Design only (task-49); implementation is T6.1 (shell, list scaffolding),
T6.2 (list + detail) and T6.3 (New run form). Tokens: [tokens.md](./tokens.md).
Flows: [flows.md](./flows.md). Components: [components.md](./components.md).

Everything on these screens comes from `RunDto` (`packages/contracts/src/run.ts`):

```ts
{ id, prompt, status, createdAt, updatedAt, startedAt?, finishedAt? }
```

and from three endpoints only: `GET /api/runs`, `GET /api/runs/:id`, `POST /api/runs`.
Anything not derivable from those is listed in [Known gaps](#known-gaps-deferred-tickets-not-hidden-assumptions) — it is **not** invented here.

## v1 scope and deferred

| In v1 | Deferred (tracked, never assumed) |
|---|---|
| Runs list + run detail from `RunDto` only; all 9 status words; empty/loading/error/404; **client-side** filter/search/sort with a 25-row-per-section cap; polling; `Retry` on `failed`; Cancel/Pause/Resume; steps Activity; native table keyboard order | server-side list query (G1); failure reason (G3); event timeline/artifacts/diff (G5, T6.2c-2); push channel (G6); derived PR words (G2); roving list focus + multi-select (T6.7 parity); toast/tabs/tooltip primitives (T6.2/T6.3) |

Rule: **a deferred item gets no UI affordance in v1** — no disabled button, no placeholder tab, no
"coming soon". The list is a client-side cap until G1 exists; the moment a filter or the cap becomes
server-side it must be wired to a contract, not to a client-side flag.

## Routes and page inventory

| Route | Page | Owns | Ticket |
|---|---|---|---|
| `/` | redirect → `/runs` | — | T6.1 |
| `/runs` | Runs list | create CTA, filter/sort, sections | T6.1 (list), T6.2 |
| `/runs/:runId` | Run detail | overview facts, retry | T6.2 |
| `*` | Not found | way back to `/runs` | T6.1 |

Rule: a run takes the full page; there is no list-plus-preview split. URL query carries list state
(`?status=&q=&sort=`) so back/forward and a shared link restore the same view.

## Runs list

### Anatomy

```
[ top bar ]        Run detail:  Runs / ‹id›            (banner landmark; app shell)
[ page head ]      Runs            12 runs            [ New run ]   (h1 + meta + one primary)
[ toolbar ]        Showing [ all statuses ▾ ]  [ Search runs        ]
[ section ]        Needs you · 2                                   (h2, section-gap above)
                   ┌──────────┬────────────────────────┬────────────┬──────────┬─────────────┐
                   │ Status   │ Run                    │ Started    │ Duration │ Updated     │
                   ├──────────┼────────────────────────┼────────────┼──────────┼─────────────┤
  row on the rail  │ ◉ ? Needs│ Fix the login redirect…│ 12 min ago │ —        │ 2 min ago   │
                   │   you    │ 3f9c2a71               │            │          │             │
                   └──────────┴────────────────────────┴────────────┴──────────┴─────────────┘
```

- One rail: the status mark, the title, the meta line and the right-hand time all share the
  `rail-gutter` 20px edge and `rail-gap` 12px text edge. Nothing floats.
- Divided rows only: no box per row, one `border-border` line under each row, a `border-border`
  line above the first row of a section. Card/section fill is `background`.
- The whole row opens the run detail. One `<a>` in the Run cell stretches over the row
  (`::after` overlay) so there is **no second link** in the row; every other cell is text.
- Row hover: `bg-hover`; row focus: `focusRing` 2px ring, inset `-2px`. Selected row: `bg-selection` (only
  used once selection ships; v1 has no multi-select).

### Columns

| # | Column | Source | ≥760px | 520–759 | <520 (stacked) |
|---|---|---|---|---|---|
| 1 | Status | `status` | dot + word, 13px | same | first line, word + time right |
| 2 | Run | `prompt` first line, **one line**, ellipsis after ≤120 code points; full text in `title` and on the detail page; short id in mono 12px `muted-foreground` under it | visible | visible | title allowed **2 lines** then ellipsis; meta (`Started`, `Duration`) under it |
| 3 | Started | `startedAt` | relative time, `—` when absent | in Run meta | in Run meta |
| 4 | Duration | `finishedAt − startedAt` | compact (`48s`, `3m 12s`, `1h 07m`), `—` for live runs | in Run meta | in Run meta |
| 5 | Updated | `updatedAt` | relative time | visible | in the status line, right-aligned |

- Numbers use `font-variant-numeric: tabular-nums`; times are `<time datetime>` with the absolute
  local time in `title`.
- A live run shows no duration. A duration is shown only for `done`/`failed`/`cancelled` rows that
  have both bookends. There is **no ticking timer** (nothing moves by itself).
- `aria-sort` lives on the `<th>`; each sortable header is a button. `Status` and `Run` are not
  sortable; `Started`, `Duration`, `Updated` are.

### Sections (fixed order) and empty sections

| # | Section head | Statuses | Rows sorted by |
|---|---|---|---|
| 1 | `Needs you · N` | `needs-you` | `updatedAt` **asc** (longest ask first) |
| 2 | `Running · N` | `starting`, `working` | `updatedAt` desc |
| 3 | `Waiting · N` | `waiting` | `createdAt` asc |
| 4 | `Recent · N` | `paused`, `interrupted` (UI word **Stopped**), `done`, `failed`, `cancelled` | `updatedAt` desc |

- A section with no rows is **not drawn**. A filtered-out section is not drawn either.
- Each section is a `<section aria-labelledby>` holding its own `<table>` with a screen-reader
  caption (`Runs: Needs you`). The status column stays in every section (it distinguishes
  `Starting` from `Working`, `Paused` from `Stopped`).
- A section longer than 25 rows renders the **first 25 rows in that section's own sort order**
  (newest-first in `Running`/`Recent`, oldest-first in `Needs you`/`Waiting`), then one quiet row
  `Show 25 more` that expands the rest **in place**; the page never paginates and never scrolls
  sideways. The cap never re-sorts a section — it only limits how many of its rows are drawn.

### Filter, sort, search (all client-side in v1)

Toolbar is one sentence plus the search field, not a row of filter buttons:

`Showing [ all statuses ▾ ]` — options: All statuses + the 9 labels (with row counts).
`[ Search runs ]` — matches `prompt` and `id`, case-insensitive, trimmed; 150ms debounce.

- Filter and search apply across sections; count badges follow the filtered set.
- URL state: `?status=needs-you&q=login&sort=updated-desc`. `?status=` takes the **stored status
  names** (`waiting`, `starting`, `working`, `needs-you`, `paused`, `interrupted`, `done`, `failed`,
  `cancelled`) — never the display labels, so the Stopped filter is `?status=interrupted`. Invalid
  values are ignored (fall back to defaults), never an error page.
- Sort control: derived from the clicked column header, `?sort=` one of `started-asc|started-desc|
  updated-asc|updated-desc|duration-asc|duration-desc`. Default (no `?sort=`): the section order
  above. Sorting is within the current section only; section order never changes.
- **One comparator, stated once:** compare the sorted column's value in the direction `?sort=` names;
  rows without a value (`—`: no `startedAt`, no duration) go **last in both directions**; ties break
  by `id` **ascending in both directions**. Order is deterministic for a given URL and data set —
  `asc` and `desc` differ only in the primary comparison and are **not** strict mirror images.
- `Clear filters` appears only when a filter/search is active.
- **v1 limitation (explicit):** filtering, sorting and the 25-row cap are **client-side only**.
  `GET /api/runs` takes no query parameters and returns the full array, so nothing here may be
  described or built as "server-paged". Server filtering/sorting/pagination need the G1 contract
  ([Known gaps](#known-gaps-deferred-tickets-not-hidden-assumptions)); above ~500 runs this is risk R1 in
  [flows.md](./flows.md).
- **No dead controls:** a filter option, sort or paging control exists only when it works with the
  data in hand; none is rendered disabled as a placeholder.

### States

| State | Trigger | Rendering |
|---|---|---|
| Initial loading | first request in flight | `aria-busy="true"` on the list region; **nothing for 300 ms**, then one line `Loading runs…` (13px `muted-foreground`). No spinner, no skeleton for tables. |
| Empty | 200 + `[]`, no filter | `EmptyState`: hero `No runs yet.` + `Start a run and its progress will appear here.` + primary `New run` + quiet `Refresh` |
| Filtered empty | 200 + `[]`, filter/search active | `EmptyState`: `No runs match these filters.` + quiet `Clear filters` (keeps `h1`) |
| Refreshing with data | poll in flight | nothing changes visually (no spinner over data); a quiet `Updated 12s ago` line next to the count, updated on success |
| Load error, no data | network/5xx | `ErrorState` (`role="alert"`): `Could not load runs.` + short reason from the envelope's `error` + `Nothing changed.` + `Try again` + quiet `Details` (envelope `code`/`message` only, never a stack) |
| Poll error, data present | poll fails after a good load | inline `banner`-role line under the toolbar: `Updates paused — retrying…` + quiet `Retry now`; the rows stay (no alert, no layout shift) |
| Forbidden/unexpected | 403/500 | same as load error; message `Could not load runs.` and the envelope code in `Details` |

### Keyboard and focus

- Row navigation is **native**: one link per row, `Tab` walks the rows, `Enter` opens. No roving
  tabindex and no ⌘/Shift row selection in v1 — decided 2026-11-08; the legacy roving-focus list
  model is a **deferred parity item for T6.7**, to be added as one shared list hook if parity
  requires it.
- `Tab` order: top bar → page head primary → toolbar (status select → search) → sortable headers →
  row links → `Show 25 more`.
- Sorting by keyboard: header button toggles asc/desc; `aria-sort` announces the state.
- On route change to a run, focus moves to the detail `h1` (`tabindex="-1"`), `document.title`
  becomes `<run title> · Runs · Worca`, and a `role="status"` region announces the page name.
- No global shortcuts in v1. `Escape` only closes any open menu/dialog; it never navigates.
- Touch: every control ≥ `controlSize.touch` (40px); rows `rowHeight.default` (48px); no hover-only
affordance (row action `…` is not planned in v1).

### Responsive

| Window | Behaviour |
|---|---|
| ≥760px | 5 columns; breadcrumb with separators; toolbar on one line |
| 520–759px | 3 columns (Status, Run, Updated); `Started`/`Duration` fold into the Run meta line; page head action keeps its label |
| <520px | table becomes one stacked block per row (cells keep `data-label`, header row is visually hidden but present for AT); meta wraps under the title, time stays on the right of the status line |
| any | never horizontal scroll; the table cell keeps the prompt on **one** line, the stacked (<520px) title wraps to **two** lines then ellipsis; the full text is always in `title` and on the detail page |

### Accessibility requirements

- Landmarks: app shell provides `banner` (top bar) and `main`; the page has exactly one `h1`
  (`Runs`), sections use `h2`; the trail is `<nav aria-label="Breadcrumb">`.
- Each table has `<caption class="sr-only">`, `<th scope="col">` headers, and one `<a>` per row.
- Status is never colour-only: the word is always in the DOM next to the dot. The dot is
  `aria-hidden="true"` whenever the word is adjacent; it takes `role="img" aria-label="<label>"`
  only where the word is not rendered (never on these two pages — keep it `aria-hidden`).
- `aria-live="polite"` single page-level region announces polling changes:
  `Run status changed to Needs you.` and `Runs updated.`
- Contract: contrast per [tokens.md](./tokens.md#contrast-wcag-22-aa-measured); 2px visible focus
  ring on every interactive element; `prefers-reduced-motion` disables the live dot pulse;
  targets ≥40px on touch; zoom to 200% must not clip or scroll sideways.
- The page is usable with JS-driven polling disabled: a manual `Refresh` is always present in the
  toolbar overflow (icon button, `aria-label="Refresh runs"`).

## Run detail

### Anatomy

```
[ top bar ]   Runs / 3f9c2a71                      [ Refresh ]  [ New run ]
[ card head ] ◉ Working   Updated 2 min ago
              Fix the login redirect so the session survives a token refresh
[ facts ]     Status    Working            (dl, label 12px muted / value 13px)
              Created   Nov 8, 14:02
              Started   Nov 8, 14:02
              Duration  —
              Run ID    3f9c2a71-…-…        [ Copy ]
[ prompt ]    Prompt  (h2) — full prompt, wrapped, selectable
[ actions ]   Retry  (only for failed)     [ Copy run ID ]
```

- `h1` = run title = first line of `prompt`, ≤120 code points, ellipsis, full text in `title`.
- Status line: dot + word (15px `heading`, tone `ink`) + `Updated <relative>` in
  `muted-foreground`; `aria-live="polite"` on a wrapper so a polled status change is announced.
- Facts are a `<dl>`: `Status`, `Created`, `Started` (`—` when absent), `Finished` (`—`), `Duration`
  (`—` while live), `Run ID` (full UUID in mono, 12px, wrapping, with a 28px `Copy` button).
- Prompt is shown in full (wrapped, `white-space: pre-wrap`), never truncated on the detail page.
- No tabs in v1: the page is **Overview** + **Activity**. `Changes`/diff still needs the
  artifact/event contracts ([Known gaps](#known-gaps-deferred-tickets-not-hidden-assumptions));
  Activity renders the `GET /api/runs/:id/steps` snapshot (T6.2c-1).

### Actions

| Action | When | Behaviour | Available |
|---|---|---|---|
| `New run` | always | opens the New run form (T6.3); v1 may link to `/runs?new=1` | yes |
| `Retry` | `status === "failed"` | `POST /api/runs { prompt }` with the same prompt → navigate to the **new** run; the failed run is unchanged (never an in-place mutation) | yes |
| `Refresh` | always | refetch this run now | yes |
| `Copy run ID` | always | clipboard + `Copied` confirmation in a `role="status"` region | yes |
| `Cancel` | `waiting`, `starting`, `working`, `needs-you`, `paused`, `interrupted` | `POST /api/runs/:id/cancel`; confirm dialog; authoritative DTO | yes (T3.2) |
| `Pause` | `starting`, `working`, `needs-you` | `POST /api/runs/:id/pause`; button pending/disabled while in flight; `409` → neutral "already changed" notice + refetch | yes (T3.10a) |
| `Resume` | `paused` | `POST /api/runs/:id/resume`; same pending/409 handling; response is the pre-start `waiting` DTO | yes (T3.10a) |
| `Stop` | — | **not rendered** — no endpoint exists | no |

`Retry` guardrails: disabled while the previous POST is in flight; confirms nothing (it creates a
new run, it does not destroy the failed one); the new run's page opens with a `role="status"` line
`New run started.` (no self-link — the person is already on the new run; the T6.3 toast reuses
the words); `Retry` is never auto-triggered.

### States

| State | Rendering |
|---|---|
| Loading | `aria-busy` on the card; nothing for 300ms, then `Loading run…` |
| Loaded | as the anatomy above |
| 404 | `ErrorState`: `Run not found.` + `It may have been deleted, or this link is wrong.` + primary `Back to runs`; still shows the trail |
| Load error | `ErrorState`: `Could not load this run.` + reason + `Nothing changed.` + `Try again` + `Details` |
| Terminal | polling stops; status line keeps the terminal word; `Retry` appears for `failed`; `Refresh` stays |
| Live | polling continues; when the status changes, the word, dot and tone change with `change` 200ms fade (fade only), and the live region announces the new word |
| Back from sleep/hidden tab | one immediate refetch on `visibilitychange` → visible; no backlog of announcements |

### Polling contract (only live mechanism available)

| Setting | Value |
|---|---|
| Interval, detail | 3000ms while status ∈ {`waiting`, `starting`, `working`, `needs-you`, `paused`, `interrupted`} and tab visible |
| Interval, list | 5000ms while any visible row is non-terminal and tab visible |
| Hidden tab | paused; single refetch on return, only if last success is older than the interval |
| Terminal | stopped for that run; list keeps polling only for its other non-terminal rows |
| Failure backoff | 3s → 6s → 12s → 30s (cap); reset on success; banner after the first failure |
| Overlap | never two requests in flight for the same resource; a manual `Refresh` cancels the timer and restarts it |
| Announcement | only transitions between two different statuses, one per change, polite |

No WebSocket/SSE exists in the API; the UI must not claim "live" or show a green "connected"
indicator. The only truthful label is `Updated <time ago>`.

### Responsive (detail)

| Window | Behaviour |
|---|---|
| ≥760px | card max width 760px on the page rail; facts in two columns; actions in the head |
| 520–759px | facts single column; actions wrap under the status line |
| <520px | title wraps to 3 lines then ellipsis; `Copy` becomes icon-only with `aria-label`; facts labels above values |

## Microcopy (English UI text)

| Slot | String |
|---|---|
| List `h1` | `Runs` |
| List count | `12 runs` / `1 run` |
| List primary | `New run` |
| Filter label | `Showing` + `All statuses` / status labels |
| Search | placeholder `Search runs`; `aria-label="Search runs by prompt"` |
| Empty | `No runs yet.` / `Start a run and its progress will appear here.` |
| Filtered empty | `No runs match these filters.` / `Clear filters` |
| Loading | `Loading runs…` / `Loading run…` |
| Refresh | `aria-label="Refresh runs"` / `"Refresh run"` |
| Poll banner | `Updates paused — retrying…` / `Retry now` |
| Load error | `Could not load runs.` / `Could not load this run.` + `Nothing changed.` + `Try again` + `Details` |
| 404 | `Run not found.` / `It may have been deleted, or this link is wrong.` / `Back to runs` |
| Row link (a11y) | `Open run: <first 60 chars of prompt>` |
| Detail facts | `Status` `Created` `Started` `Finished` `Duration` `Run ID` `Prompt` |
| Retry | `Retry`; `aria-label="Create a new run with the same prompt"` |
| Retry confirmation | `New run started.` — a page-level `role="status"` line on the new run's page in v1, no self-link; the T6.3 toast reuses the words |
| Time values | `just now`, `2 min ago`, `3h ago`, `Sep 12`, `Sep 12, 2025`; `title` = absolute local date-time |
| Durations | `48s`, `3m 12s`, `1h 07m`; `—` when unknown |
| Live announcements | `Run status changed to Needs you.` / `Runs updated.` |
| Copy feedback | `Copied` (1200ms) / `Copy failed` |

Capitalisation: sentence case, no trailing ellipsis in labels, an em dash `—` for "no value".
`Run` is the noun for the entity, `New run` for the action; never `Pipeline`, `Job`, `Task`.

### Activity (steps) — T6.2c-1

- Section below Overview/actions: `h2 Activity`, an ordered `<ol aria-label="Run steps">` from
  `GET /api/runs/:id/steps` (oldest-first). Each row: step-state mark + word
  (`pending`/`running`/`done`/`failed`/`skipped`/`cancelled`, tone never colour-only), `nodeId`
  (falling back to `nodeExecutionId`), `Attempt N`, `Cycle N` when >0 (0-based graph visits), `Created`/`Updated`
  relative `<time>` values, and a terminal duration.
- `StepDto` has no step `startedAt`/`finishedAt`; the duration is created → last transition and is
  shown only for terminal step states (`—` while pending/running). This is the T5.5c contract gap,
  not invented data.
- Empty state for a prompt-only run: `No steps — this run has no workflow.` Loading is a quiet
  line; load/retry and poll-pause states mirror the Overview. Polling uses the same 3 s detail
  cadence with hidden-tab pause; step changes are announced once per poll in a polite region.
- No tabs/artifacts/logs here — the event timeline and artifacts stay T6.2c-2 (G5).

### Timeline, Artifacts, Changes — T6.2c-2

- **Timeline**: `GET /api/runs/:id/events` cursor append (`after=last sequence`,
  limit 200): ordered `<ol role="log" aria-label="Run events">`, sequence/type,
  relative + absolute time, typed payload summaries (step state/node/attempt/
  cycle, artifact kind/sha/size, warning code/message, approval question/answer,
  loop from→to/cycle). Poll 3 s while the run is live, hidden-tab pause, load
  error/retry, `Showing the latest N events` note when capped, polite
  announcement of appended counts (not on first load). Prompt-only runs hide
  the section.
- **Artifacts**: `GET /api/runs/:id/artifacts` grouped by `nodeExecutionId`
  (run-level group when null): kind, attempt, media type, size, short sha.
  Selecting loads `…/artifacts/:id/content`: text/markdown in `<pre>`, JSON
  pretty-printed, diff lines coloured by prefix, never `dangerouslySetInnerHTML`.
  >2 MiB or binary → `Download` link (same-origin content URL, `download` attr)
  with a size note. Per-artifact 404/500 → inline error + Try again; artifacts
  list has loading/error/empty states; prompt-only runs hide the section.
- **Changes**: rendered only when a `diff` artifact exists (no dead tab), reusing
  the safe diff `<pre>`; no syntax-highlighting dependency.
- Layout is anchored sections (no tabs in v1): Overview → Activity → Timeline →
  Artifacts → Changes. URL state for tabs is unnecessary while all sections are
  anchored.

## Known gaps (deferred tickets, not hidden assumptions)

Each gap below is a **deferred ticket target**, not an assumption baked into the UI. "No ticket yet"
means exactly that: it must be cut before the surface can be called complete.

| # | Gap | Consequence in v1 | Deferred to |
|---|---|---|---|
| G1 | `GET /api/runs` has no `limit`/`cursor`/`status`/`q`/`sort` params | filtering/sorting/paging are client-side; 25 rendered rows per section (hard cap) | **new ticket**: list query contract, Epic 3 — no ticket yet |
| G2 | Derived words `ready`/`stopped`/`in-review`/`merged` need PR data absent from `RunDto` | only the 9 stored statuses are shown; no ship/merge language | PR/artifact fields on `RunDto`; parity scope of T6.4/T6.7 — no ticket yet. Note: `stopped` is now the UI word for `interrupted`, so a returning derived word needs a different label |
| G3 | `RunDto` carries no failure reason or message | `failed` shows the generic word + `Retry`; `Details` cannot explain the failure | **new contract ticket** (`error`/`failureReason` field) — no ticket yet |
| G4 | `Stop` has no endpoint | `Stop` is not rendered (dead controls forbidden); Cancel/Pause/Resume are wired | stop/abort nuance — no ticket yet |
| G5 | No approval-banner/answer endpoint | Approval events are shown in the Timeline, but answering stays unimplemented | approval/needs-you flow — post-freeze ticket |
| G6 | No push channel (WS/SSE) | polling only, with the intervals above | evaluated post-v1; streaming contract — no ticket yet |
| G7 | `CreateRunInput.mock` is not a user-facing choice | not surfaced in v1 | product decision in T6.3 |

## Decisions (Lead, 2026-11-08)

| # | Question | Decision | Consequence in these docs |
|---|---|---|---|
| 1 | Roving list focus vs native table order | **native table order in v1**; roving focus + ⌘/Shift selection deferred to T6.7 parity | [Keyboard and focus](#keyboard-and-focus) states it; no selection code or UI in v1 |
| 2 | AA input borders vs legacy quiet border | **AA borders accepted** (`#7C7C84` / `#75757D`); visual deviation from legacy `#E2E2E6` is intentional | [tokens.md](./tokens.md#contrast-wcag-22-aa-measured), notes 2 |
| 3 | User-facing word for `interrupted` | **`Stopped` in the UI**; stored/API name stays `interrupted` | status map in [tokens.md](./tokens.md#run-statuses-and-tone-mapping); microcopy and flows use `Stopped` |
| 4 | 25-row cap + client-side filtering | **accepted for v1**, stated as a client-side cap until G1 | [v1 scope](#v1-scope-and-deferred) and [Filter, sort, search](#filter-sort-search-all-client-side-in-v1) |

Still open, not blocking v1: the 25-row figure is a judgement call; if `GET /api/runs` approaches
~500 rows, G1 stops being cosmetic. Revisit when the list query contract is cut.
