# `common/ui` component contracts

The shared presentational layer of the Worca web client (`apps/web/src/common/ui/`). These are the
only building blocks a page or module may compose for the Runs surfaces; everything is
**props-only, no data fetching, no business logic, no global state** (T6.1 FEOD profile).

- Base: shadcn/ui components, adapted to the Worca tokens ([tokens.md](./tokens.md)). A component
  that shadcn ships is a thin wrapper — same names, same a11y baseline — with Worca variants added.
- Imports are direct (`@/common/ui/button`); **no barrel** in `common/ui` (T6.1 rule). A module may
  re-export only what it owns.
- Styling: tokens only (`bg-status-*`, `text-muted-foreground`, `rounded-md`, `gap-2`), no raw hex,
  no arbitrary `[13px]` values, no second design language.
- Every component has a Vitest + RTL test for its states and an axe check in T6.1.

## Ownership

| Folder | Holds | Must not |
|---|---|---|
| `common/ui/` | presentational primitives in this file | fetch, read env, navigate, format domain statuses |
| `common/config/` | generated `theme.css`, route config, query-client config, constants | render React, import `common/ui` |
| `modules/runs/` | run data hooks, `RunDto` decode, status map, polling | own visual primitives |
| `pages/runs/` | composition: list page, detail page | contain styling beyond layout |

The **status map** (`RunStatus → {label, tone, dot, pulse, symbol}`) is data from
`tokens.json` rendered by `modules/runs`; `common/ui/badge` and `common/ui/status-dot` receive a
tone, never a `RunStatus`.

## Inventory

| Component | File | shadcn base | Used by |
|---|---|---|---|
| Button | `button.tsx` | `button` + `cva` variants | every action, form footers |
| Input / Textarea / Field | `input.tsx`, `textarea.tsx`, `field.tsx` | `input`, `label` | New run form, future filters |
| Badge | `badge.tsx` | `badge` | status chips, counts, filter tokens |
| Card | `card.tsx` | `card` | run detail facts, dialog bodies |
| EmptyState | `empty-state.tsx` | — (composed) | empty list, filtered empty |
| ErrorState | `error-state.tsx` | `alert` | load errors, form-level errors |
| Spinner | `spinner.tsx` | — | action pending, `Refresh` in flight |
| Table primitives | `table.tsx` | `table` | Runs list sections |
| StatusDot | `status-dot.tsx` | — | status mark on the rail, detail head |

Not in `common/ui` in v1: toast (T6.3), dialog and select wrappers (T6.3), tooltip (T6.2), tabs
(T6.2 diff/activity), pagination (server-side pagination does not exist — G1). Until the toast
exists, a confirmation is a page-level `role="status"` line (e.g. `New run started.`) rendered by
the page, not by a shared toast primitive.

## Button

`variant`: `secondary` (default) · `primary` · `outline` · `ghost` · `destructive` · `link`.
`size`: `sm` (28px) · `default` (32px) · `lg` (40px) · `icon` (square) — each size is a `controlSize` token (height, `paddingX`, type) in [tokens.json](./tokens.json); `lg` is at most once per view.

| Prop | Type | Default | Contract |
|---|---|---|---|
| `variant` | union above | `secondary` | `primary` is ink in light / paper in dark; one per view region |
| `size` | union above | `default` | `lg` at most once per view (`Start run`); touch screens raise every size to 40px |
| `loading` | boolean | `false` | renders leading `Spinner`, sets `aria-busy="true"`, blocks pointer and `Enter`; keeps width stable |
| `disabled` | boolean | `false` | native `disabled`; use `loading` for an in-flight request so focus is not lost |
| `icon` | ReactNode | — | `iconSize.sm` (14px) icon from the shared icon set; never a typed `+`, `×`, `▾` |
| `type` | `"button" \| "submit"` | `"button"` | `submit` only inside a form footer |
| `asChild` | boolean | `false` | for links; a link keeps its `href` semantics |

Accessibility contract

- Visible label of 1–3 words, verb first (`New run`, `Try again`, `Clear filters`). Icon-only buttons
  **must** carry `aria-label` (`Copy run ID`, `Refresh runs`) and a `title` with the same words.
- Focus: `focusRing.width` 2px `ring`, offset `focusRing.offset` (2px); never removed. Keyboard: `Enter` and `Space` activate.
- `loading` is the only busy signal: no page spinner, no toast for progress.
- `destructive` may be a solid `bg-destructive text-destructive-foreground` button — that pair is
  AA at every size (5.75:1 light, 7.67:1 dark) — or a quiet tinted style
  (`bg-status-danger-bg text-status-danger-ink`). The 3.18:1 figure is white on `status-danger-solid`,
  which is a decorative bar/large-mark fill — never a dot, glyph or text background
  ([tokens.md](./tokens.md)).
- A button that cannot do anything right now is not rendered (dead/disabled buttons are forbidden,
  e.g. no `Cancel` for a run — G4).

## Input / Textarea / Field

| Component | Prop | Contract |
|---|---|---|
| `Input` | `invalid` | `aria-invalid="true"`, `border-input` → `border-destructive` |
| `Input` | `size` (`sm` 28 / `default` 32) | fields stay 32px on touch |
| `Textarea` | `rows` (min 3) | scrolls past its rows; no auto-grow beyond 8 rows |
| `Field` | `label`, `description?`, `error?`, `required?`, `id` | wires `htmlFor`, `aria-describedby`, `aria-invalid`; renders `Label`, control, help text and one error line |
| `Field` | `error` | 12px `text-status-danger-ink`; appears **after** the control; never replaces the help text |

- Labels are always visible (a placeholder is not a label). Placeholder is `muted-foreground` and
  never the only instruction.
- Boundary: `border-input` at full strength (AA ≥3:1). Focus keeps the ink border **and** adds the
  focus ring (the ring is the indicator, the border is the shape).
- Required fields are marked by `required` + the word `(required)` in the label; errors say what to
  do (`Enter a prompt to start a run.`), not `Invalid input`.
- `AutoComplete` and `inputMode` are set by the caller; a prompt field uses `autocomplete="off"`,
  `spellcheck="true"`.

## Badge

`variant` = tone: `neutral` · `live` · `attention` · `success` · `danger`; `outline` is a boolean modifier, not a sixth tone.
`size`: `sm` (`badgeSize.sm` 18px, default) · `md` (`badgeSize.md` 20px).

| Prop | Type | Default | Contract |
|---|---|---|---|
| `variant` | 5-tone union | `neutral` | fill/ink map 1:1 to `bg-status-<tone>-bg text-status-<tone>-ink` |
| `outline` | boolean | `false` | transparent fill, `text-status-<tone>-ink`, `border border-status-<tone>-line` — the only badge with a border |
| `dot` | boolean | `false` | optional leading `indicator.badgeDot` (6px) dot in `status-<tone>-ink` (same ink fill as StatusDot); the **word stays** |
| `count` | boolean | `false` | tabular numerals, `caption` token (11px/400) |
| `asChild` | boolean | `false` | only for a Badge acting as a link (rare) |

- 18px tall, `caption-strong` (11px/500), radius `xs` 4px, filled tint; only `outline` adds the
  `status-<tone>-line` border and drops the fill. Sentence case, never uppercase.
- Colour never carries meaning alone: the label is always present. A badge whose tone is the only
  difference between two states is a bug.
- Status labels are the 9 from [tokens.md](./tokens.md#run-statuses-and-tone-mapping); a badge never
  renders a raw enum (`needs-you` → `Needs you`, `interrupted` → `Stopped`).

## Card

`Card` · `CardHeader` · `CardTitle` · `CardDescription` · `CardContent` · `CardFooter`.

| Prop | Contract |
|---|---|
| `as` (CardTitle) | `h2` (default) or `h3`; never `h1`, never a `div` that looks like a heading |
| `aria-labelledby` | the card is a `<section>` when it has a title; the title id is wired by `CardHeader` |
| fill / border | `bg-card` + `border-border`, radius `md` 8px, padding `card-pad` 24px; no shadow at rest |
| `CardFooter` | actions right-aligned with `control-gap`; at most one `primary` per card |

- The page **and** the card share `background`; the card is separated by its 1px border, not a
  different fill.
- A card head that holds the run state uses `heading` 15px/600 for the state word, not the page title
  size.

## EmptyState

| Prop | Type | Contract |
|---|---|---|
| `title` | string | one sentence, ends with a period (`No runs yet.`); renders `hero` 32px → 22px below 760px |
| `description` | string? | one sentence explaining what will appear |
| `action` | ReactNode? | at most one `primary` |
| `secondaryAction` | ReactNode? | optional quiet action |
| `headingLevel` | `2 \| 3` | default `2`; never `1` |

- Centred in the content area, max width 46ch for the description; no illustration, no icon frame,
  no product tour.
- Not a live region; not announced on mount (the page heading is enough).
- A filtered-empty variant uses the same component with `Clear filters` as the quiet action and the
  `h1` kept.

## ErrorState

| Prop | Type | Contract |
|---|---|---|
| `title` | string | what failed, in words (`Could not load runs.`) |
| `description` | string? | one sentence the person can act on; never a stack, never a raw error body |
| `code` | string? | envelope `code` (`NOT_FOUND`, `INTERNAL`) shown only inside `Details` |
| `onRetry` | `() => void`? | renders `Try again` as the primary |
| `details` | string? | disclosure with the envelope `code`/`message`; `<details>` + `<summary>Details</summary>` |
| `role` | `"alert" \| "status"` | default `alert` for load failures; `status` for non-blocking inline errors |

- Structure: title (`body-strong`), description (`muted-foreground`), actions row (`Try again`,
  `Details`), all inside the page rail.
- Copy rules: `Could not load runs.` / `Could not load this run.` / `Could not start the run.`; the
  page never says "Something went wrong" (it says what failed) and never shows an HTTP status.
- Focus: on mount of a full-page error, focus moves to the error heading (`tabindex="-1"`); for a
  form-level error, focus moves to the first invalid field instead, not to the alert.
- A 404 is a **different** message: `Run not found.` + `Back to runs`, no `Try again`.

## Spinner

| Prop | Type | Contract |
|---|---|---|
| `size` | `"sm"` 14px · `"md"` 16px | matches the text it sits beside |
| `label` | string? | visually hidden text (`Loading`) for a standalone spinner |
| `tone` | `current` (default) | inherits `currentColor`; no fixed colour |

- Standalone: `role="status"` + `aria-live="polite"` + `sr-only` label.
- Inside a `Button` with `loading`: `aria-hidden="true"` (the button already says `aria-busy`);
  no second live region.
- **Restricted use (legacy rule kept):** never for table or card content loading. Content loading is
  a quiet text line after 300ms (`Loading runs…`). A spinner appears only for an action in flight
  (submit, retry, manual refresh).
- `prefers-reduced-motion`: a non-rotating ellipsis/`…` state or 0ms rotation; the control must stay
  visibly busy via `aria-busy`.

## Table primitives

`Table` · `TableHeader` · `TableBody` · `TableRow` · `TableHead` · `TableCell` · `TableCaption`.

| Piece | Contract |
|---|---|
| `Table` | semantic `<table>`; `w-full`, `border-collapse`; **no outer border**, no card box; `caption` is `sr-only` unless the section head is not adjacent |
| `TableHead` | `<th scope="col">`, `meta-strong` (12px/600) `muted-foreground`, left aligned, `border-b border-border`, `white-space: nowrap` |
| `TableHead sortable` | wraps a `<button>` with the column name and a direction icon; `aria-sort` on the `<th>` (`ascending`/`descending`/`none`); the button's `aria-label` is `Sort by Updated, newest first` |
| `TableRow` | `border-b border-border`, height `rowHeight.default` (48px), `hover:bg-hover`, focus ring inset `focusRing.insetOffset`; one row = one link, see below |
| `TableCell` | 13px, `padding: 8px 12px 8px 0`; numeric cells `tabular-nums`; first cell keeps the rail mark |
| `TableCell numeric` | `text-right`; a missing value is `—` (`muted-foreground`), never an empty cell |
| Responsive | under 520px the table stacks: `display: block` rows, each `TableCell` keeps `data-label` and renders it before the value; the `<thead>` is visually hidden but remains for AT; **never horizontal scroll** |

Row-link pattern (a11y): the Run cell holds exactly one `<a>`; it stretches over the row with an
`::after` overlay (`position: relative` row), so the whole row is clickable and there is no second
interactive element inside the row. Hover/focus states belong to the row; the link receives the
focus ring. No `onClick` on `<tr>`.

## StatusDot

| Prop | Type | Contract |
|---|---|---|
| `tone` | tone union | fill `bg-status-<tone>-ink` for **every** tone (≥5.3:1 on the page in both themes) |
| `state` | `"filled" \| "hollow" \| "symbol"` | hollow border `status-<tone>-ink` = `waiting`/`cancelled`; symbol = `needs-you` (`?`) / `failed` (`!`), same `ink` fill with a `background` glyph |
| `pulse` | boolean | `starting`/`working` only; runs `motion.pulse` (2000ms, opacity 0.72→1, `ease-in-out`); off under `prefers-reduced-motion`, in a hidden tab and at a terminal status; never changes layout; at 0.72 the dot is still 3.09:1 over the light page |
| `label` | string? | when the word is **not** adjacent, the dot becomes `role="img" aria-label="<label>"`; otherwise it is `aria-hidden="true"` |
| `size` | `indicator.dot` 8px · `indicator.symbol` 12px | 12px only for `symbol` |

- 8px dot, 12px symbol circle, both filled with `status-<tone>-ink`; the symbol glyph is
  `background` (see [tokens.md](./tokens.md#status-tones)). The tone's `solid` is never used for a
  dot or a glyph — it is a decorative bar/large-mark fill only.
- A dot never stands alone without a text alternative somewhere in the same row/heading.
- No tooltip as the only source of the state; the word (or `aria-label`) carries it.

## Cross-cutting rules

1. **One primary per view region**; everything else is `secondary`/`ghost`/`outline`.
2. **No dead controls.** If the API cannot do it, the control is not rendered (G4/G5).
3. **No colour-only meaning**; no icon-only control without `aria-label`; no placeholder as label.
4. **Loading:** action → `Spinner` in the control; content → quiet line after 300ms; never both.
5. **Errors:** what failed + what to do + `Try again`; never a raw error, never an HTTP code outside
   `Details`.
6. **Focus** always visible (`ring` 2px, offset 2px; `-2px` inside rows/tabs).
7. **Motion** only on a state change, fade only, `quick`/`change` durations; no page transitions.
8. **Every new component** added here needs: variants table, a11y contract, RTL tests for its states,
   and a row in this file. A component used once stays in its module.

## Test contract (T6.1)

Each component ships: default render, each variant/size snapshot-free assertion (class/token presence),
disabled/loading behaviour, keyboard activation, and an `axe` assertion (no violations). Table adds:
sort `aria-sort` toggling, stacked mode labels, row-link single-tab-stop. EmptyState/ErrorState add:
heading level, `role`, `Try again` wiring, no raw error text.
