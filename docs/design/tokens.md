# Design tokens — Worca web client

Single source of truth: [`tokens.json`](./tokens.json). This page explains the values and how
they reach Tailwind CSS v4 + shadcn/ui. Nothing in `apps/web` may hard-code a hex, px size,
radius, shadow or z-index: it uses a token.

- **Status: proposed** (task-49). Generated artifact in T6.1: `apps/web/src/common/config/theme.css`.
  `tokens.json` → generator → `theme.css`; the generated file is never hand-edited.
- Values are **sRGB hex**, not `oklch`: the legacy Worca palette is sRGB and T6.7 compares against it.
  Converting to `oklch` is allowed only if every contrast check below still passes.
- Dark mode is the `.dark` class on `<html>` (shadcn convention) plus `color-scheme: dark`; the
  system preference only seeds the first paint.

## Wiring (Tailwind v4 + shadcn convention)

```css
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));

/* Raw values: the generated half of theme.css. */
:root { /* … see the block below … */ }
.dark { /* … see the block below … */ }

/* Expose every token as a Tailwind colour/utility. */
@theme inline { /* … see the block below … */ }
```

### `:root` (light)

```css
  --background: #FFFFFF;          --foreground: #18181B;
  --card: #FFFFFF;                --card-foreground: #18181B;
  --popover: #FFFFFF;             --popover-foreground: #18181B;
  --primary: #18181B;             --primary-foreground: #FFFFFF;
  --secondary: #F4F4F5;           --secondary-foreground: #18181B;
  --muted: #F4F4F5;               --muted-foreground: #63636B;
  --accent: #F0F0F2;              --accent-foreground: #18181B;
  --destructive: #B23F33;         --destructive-foreground: #FFFFFF;
  --border: #EEEEF0;              --border-strong: #E2E2E6;
  --input: #7C7C84;               --ring: #18181B;
  --field: #F4F4F5;               --hover: #F0F0F2;
  --selection: #ECECEF;           --scrim: rgba(24,24,27,0.42);
```

### `.dark`

```css
  --background: #141416;          --foreground: #EDEDEF;
  --card: #141416;                --card-foreground: #EDEDEF;
  --popover: #1D1D21;             --popover-foreground: #EDEDEF;
  --primary: #EDEDEF;             --primary-foreground: #141416;
  --secondary: #1F1F23;           --secondary-foreground: #EDEDEF;
  --muted: #1F1F23;               --muted-foreground: #A1A1A9;
  --accent: #222227;              --accent-foreground: #EDEDEF;
  --destructive: #F08C7E;         --destructive-foreground: #141416;
  --border: #26262B;              --border-strong: #35353B;
  --input: #75757D;               --ring: #EDEDEF;
  --field: #1F1F23;               --hover: #222227;
  --selection: #2A2A30;           --scrim: rgba(0,0,0,0.62);
```

### `@theme inline`

```css
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);                    --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);              --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);              --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);          --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);                  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);                --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);      --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);                --color-border-strong: var(--border-strong);
  --color-input: var(--input);                  --color-ring: var(--ring);
  --color-field: var(--field);                  --color-hover: var(--hover);
  --color-selection: var(--selection);          --color-scrim: var(--scrim);
  --color-status-neutral-solid: var(--status-neutral-solid);     /* …and ink/bg/line for all five tones */
```

Utility names that follow: `bg-background`, `text-muted-foreground`, `border-border`,
`bg-status-attention-bg`, `text-status-danger-ink`, `border-status-neutral-line`, `divide-border`,
`ring-ring`, `rounded-md`. The five tones are **only** used through the status map below.

## Colour roles

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#FFFFFF` | `#141416` | page; the card sits on the same surface |
| `card` / `card-foreground` | `#FFFFFF` / `#18181B` | `#141416` / `#EDEDEF` | card fill and its text |
| `popover` | `#FFFFFF` | `#1D1D21` | menus, dialogs, popovers (one step lighter than the page in dark) |
| `primary` / `primary-foreground` | `#18181B` / `#FFFFFF` | `#EDEDEF` / `#141416` | the one primary action |
| `secondary` | `#F4F4F5` | `#1F1F23` | secondary control fill |
| `muted` / `muted-foreground` | `#F4F4F5` / `#63636B` | `#1F1F23` / `#A1A1A9` | quiet fill; meta lines, help, placeholders |
| `accent` | `#F0F0F2` | `#222227` | hover fill for borderless rows and menu items |
| `destructive` | `#B23F33` | `#F08C7E` | destructive text/border (AA as text) |
| `border` / `border-strong` | `#EEEEF0` / `#E2E2E6` | `#26262B` / `#35353B` | decorative dividers |
| `input` | `#7C7C84` | `#75757D` | form-control boundary, ≥3:1 on `field` (WCAG 1.4.11) |
| `ring` | `#18181B` | `#EDEDEF` | focus ring, 2px + 2px offset |
| `field` | `#F4F4F5` | `#1F1F23` | input/textarea fill |
| `hover` | `#F0F0F2` | `#222227` | row / menu-item hover |
| `selection` | `#ECECEF` | `#2A2A30` | selected row, active tab underlay |
| `scrim` | `rgba(24,24,27,.42)` | `rgba(0,0,0,.62)` | dialog backdrop |

## Status tones

Five tones, and **only** these five may be coloured. A tone has four slots: `solid` (decorative
bar/large mark — never a dot, glyph or text), `ink` (text, dot fill, symbol fill), `bg` (tinted chip),
`line` (tinted border).

| Tone | Light solid / ink / bg / line | Dark solid / ink / bg / line |
|---|---|---|
| `neutral` | `#A1A1A9` / `#55555B` / `#F4F4F5` / `#DCDCE0` | `#6E6E76` / `#B4B4AE` / `#26262B` / `#3A3A40` |
| `live` | `#B39A0E` / `#7A6A00` / `#F7F3D6` / `#E4D98C` | `#ECD86A` / `#ECD86A` / `#2E2A18` / `#5A4F1E` |
| `attention` | `#E07A1F` / `#A2520C` / `#FCEEDD` / `#F0D3AE` | `#EE8A2C` / `#F0B45A` / `#33261A` / `#4A3A1E` |
| `success` | `#5BAE5B` / `#2F7A38` / `#E2F3DF` / `#B9DCB6` | `#8FD48F` / `#8FD48F` / `#1C2F1D` / `#2F4A30` |
| `danger` | `#E76A5A` / `#B23F33` / `#FBE3E0` / `#EBBAB3` | `#F08C7E` / `#F08C7E` / `#34201D` / `#5A3230` |

`live` is lemon and `attention` is orange on purpose: at 8px, side by side, running and needs-you
must read as two colours (legacy rule kept). `solid` is a bar/large-mark fill only — never a dot,
glyph or text background; text and dots use `ink`, tinted chips use `bg` + `ink`.

**Dot and symbol fill (one rule, all tones):** an 8px dot is filled with the tone's `ink` — 5.30:1
to 7.40:1 on the light page and 7.67:1 to 12.79:1 on the dark at **full opacity**, so every dot
clears 3:1 without a per-tone exception. The live dot breathe bottoms out at opacity 0.72
(3.09:1 over the light page and higher in dark), so even mid-animation the dot stays above the 3:1
non-text minimum; the 5.3:1 figure is an at-rest measurement. A 12px symbol circle (`?`, `!`) is also `ink`-filled; its glyph is
`background` (5.60:1 / 5.75:1 light, 9.97:1 / 7.67:1 dark). The tone's `solid` is a **decorative**
fill for bars and large marks only — it never carries a state by itself and no contrast minimum is
claimed for it (the light `solid` values are 2.6–3.2:1 on the page).

### Run statuses and tone mapping

| Status | Label | Tone | Dot | Pulse | Symbol |
|---|---|---|---|---|---|
| `waiting` | Waiting | `neutral` | hollow | no | — |
| `starting` | Starting | `live` | filled | yes | — |
| `working` | Working | `live` | filled | yes | — |
| `needs-you` | Needs you | `attention` | symbol | no | `?` |
| `paused` | Paused | `neutral` | filled | no | — |
| `interrupted` | Stopped | `neutral` | filled | no | — |
| `done` | Done | `success` | filled | no | — |
| `failed` | Failed | `danger` | symbol | no | `!` |
| `cancelled` | Cancelled | `neutral` | hollow | no | — |

The UI word for `interrupted` is **Stopped**; the stored/API name stays `interrupted` (Lead decision
2026-11-08). The status map is the only place the two names meet.

Rule: a status word is text in the tone's `ink` on the page, never in `solid`; `solid` is for the
dot and the progress bar. The three neutral statuses stay apart by word and dot style — never by a
new colour. Derived presentation words (`ready`, `stopped`, `in-review`, `merged`) are **not** in
this table: they need PR data that `RunDto` does not carry (see [runs-ui.md](./runs-ui.md#known-gaps-deferred-tickets-not-hidden-assumptions)).

## Spacing

Base `4px`. Semantic aliases are what components use.

| Semantic | Value | Use |
|---|---|---|
| `page-x` / `page-y` | 24px / 32px | page padding |
| `rail-gutter` / `rail-gap` | 20px / 12px | the one rail and its text edge |
| `card-pad` / `tile-pad` | 24px / 16px | card and tile padding |
| `control-gap` | 8px | between a control and its label/icon |
| `section-gap` | 32px | between page sections |

Scale for the rest: `0, 2, 4, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64`px (`10px` is the `2.5` step, used by the sm/field `paddingX`).

## Radius

| Token | Value | Use |
|---|---|---|
| `xs` | 4px | chips, badges, counts |
| `sm` | 6px | buttons, inputs, filter chips, menu items, highlighted rows |
| `md` | 8px | cards, dialogs, popovers |
| `lg` | 12px | the one large surface (future composer); not used in Runs |
| `pill` | 999px | switch tracks only |

`--radius: 8px` is set so shadcn's derived `--radius-sm|md|lg` keep working; Worca components use
the explicit tokens above.

## Control sizes

| Token | Height | Padding X | Type | Use |
|---|---|---|---|---|
| `controlSize.sm` | 28px | 10px (`space[2.5]`) | `label-sm` | `btn-sm`, icon buttons, filter chips, row actions |
| `controlSize.default` | 32px | 12px (`space[3]`) | `label` | buttons, tabs, dialog actions |
| `controlSize.lg` | 40px | 16px (`space[4]`) | `body-strong` | at most one per view (`Start run`) |
| `controlSize.icon` | pairs with the size | 0 | — | square icon button |
| `controlSize.field` | 32px | 10px (`space[2.5]`) | `body` | input, textarea, select; stays 32px on touch |
| `controlSize.touch` | 40px | — | — | minimum height of every control on touch screens |


## Icon, indicator and focus sizes

| Token | Value | Use |
|---|---|---|
| `iconSize.sm` | 14px | icon inside a control |
| `iconSize.md` | 16px | standalone icon |
| `indicator.dot` | 8px | status dot |
| `indicator.symbol` | 12px | symbol circle (`?`, `!`) |
| `indicator.badgeDot` | 6px | leading dot inside a Badge |
| `badgeSize.sm` | 18px | Badge height (default) |
| `badgeSize.md` | 20px | Badge height (with a count) |
| `focusRing.width` | 2px | focus-visible ring |
| `focusRing.offset` | 2px | ring offset |
| `focusRing.insetOffset` | −2px | rows and tabs use the inset offset |
| `rowHeight.default` | 48px | a Runs list row |
| `rowHeight.compact` | 40px | dense panel rows only |

## Typography

Family: `Inter` (400/500/600, bundled locally) for UI; `JetBrains Mono` for ids, branches, diffs.
No 700. Sentence case everywhere, no uppercase kickers.

| Role | Size / line-height | Weight | Use |
|---|---|---|---|
| `caption` | 11px / 1.5 | 400 | counts in tab badges, hints |
| `caption-strong` | 11px / 1.5 | 500 | chips, badges, kind markers |
| `meta` | 12px / 1.5 | 400 | meta lines, help, status detail, time values |
| `meta-strong` | 12px / 1.5 | 600 | table headers, section sub-heads |
| `label-sm` | 12px / 1.5 | 500 | sm control labels, filter chips, row actions |
| `body` | 13px / 1.5 | 400 | rows, fields, prompts |
| `label` | 13px / 1.5 | 500 | default control labels, buttons, tabs |
| `body-strong` | 13px / 1.5 | 600 | a row title that must lead |
| `heading` | 15px / 1.25 | 600 | section head, status word in a card head, figures |
| `title` | 18px / 1.25 | 600 | detail page title |
| `page` | 22px / 1.25 | 600 | list page title |
| `hero` | 32px / 1.25 | 600 | empty-state hero only (22px below 760px) |

`page` and `title` take `tracking: -0.02em`, `heading` takes `-0.01em`. A head is never smaller or
weaker than what it heads.

## Shadow, z-index, motion, breakpoints

| Shadow | Light | Dark |
|---|---|---|
| `menu` | `0 12px 34px rgba(24,24,27,.12)` | `0 12px 34px rgba(0,0,0,.6)` |
| `pop` | `0 6px 28px rgba(24,24,27,.10), 0 1px 2px rgba(24,24,27,.06)` | `0 6px 28px rgba(0,0,0,.55), 0 1px 2px rgba(0,0,0,.4)` |
| `sheet` | `0 18px 60px rgba(24,24,27,.14), 0 2px 6px rgba(24,24,27,.06)` | `0 18px 60px rgba(0,0,0,.65), 0 2px 6px rgba(0,0,0,.4)` |

No shadow at rest — only a floating surface (menu, popover, dialog, dock) takes one.

| z-index | Value | Layer |
|---|---|---|
| `sticky` | 10 | sticky table head / page bar |
| `dock` | 20 | bottom dock |
| `dropdown` | 30 | menu, select |
| `overlay` | 40 | scrim |
| `modal` | 50 | dialog |
| `toast` | 60 | toast |
| `tooltip` | 70 | tooltip |

Motion: `quick 150ms`, `change 200ms`, `flash 1200ms`, one easing
`cubic-bezier(0.2, 0, 0, 1)`. Fade in/out only — never slide, bounce, count-up or page transition.
Nothing moves by itself, with **one exception**: the live status dot breathes
(`motion.pulse`: 2000ms period, opacity 0.72→1, `ease-in-out`) while a run is `starting` or
`working` — it never changes layout and stops under `prefers-reduced-motion`, in a hidden tab and at
a terminal status. `prefers-reduced-motion` makes every duration 0ms and replaces the pulse with a
static dot.

| Breakpoint | Value | Meaning |
|---|---|---|
| `sm` | 520px | below this a component stacks (side by side → one above the other) |
| `md` | 760px | below this the top bar collapses to `‹ Runs`, columns drop |
| `lg` | 1080px | side column threshold (not used in Runs v1) |
| `xl` | 1440px | wide reading measure cap |

Tailwind breakpoints are min-width; "below N" rules use `max-sm:` / `max-md:` / `max-lg:`.
Component-internal stacking uses container queries (the component's own width), not the window.

## Contrast (WCAG 2.2 AA, measured)

Target: **4.5:1 for normal text** — all text below 24px, and bold text below 18.66px — and **3:1
only for large text** (≥24px, or ≥18.66px when bold) and for UI component boundaries. The page (22px)
and title (18px) sizes sit below the 24px branch, so they are held to 4.5:1.

Measured 2026-11-08 from `tokens.json`. Re-measure whenever a value moves; a failing pair blocks the PR.

| Pair | Min | Light | Dark |
|---|---|---|---|
| `foreground` on `background` | 4.5 | 17.72 | 15.74 |
| `muted-foreground` on `background` | 4.5 | 5.95 | 7.17 |
| `muted-foreground` on `muted` | 4.5 | 5.42 | 6.40 |
| `primary-foreground` on `primary` | 4.5 | 17.72 | 15.74 |
| `neutral.ink` on `neutral.bg` | 4.5 | 6.74 | 7.23 |
| `live.ink` on `live.bg` | 4.5 | 4.82 | 9.99 |
| `attention.ink` on `attention.bg` | 4.5 | 4.91 | 7.94 |
| `success.ink` on `success.bg` | 4.5 | 4.57 | 8.13 |
| `danger.ink` on `danger.bg` | 4.5 | 4.70 | 6.39 |
| `neutral.ink` on `background` | 4.5 | 7.40 | 8.83 |
| `live.ink` on `background` | 4.5 | 5.40 | 12.79 |
| `attention.ink` on `background` | 4.5 | 5.60 | 9.97 |
| `success.ink` on `background` | 4.5 | 5.30 | 10.50 |
| `danger.ink` on `background` | 4.5 | 5.75 | 7.67 |
| `input` on `field` (control boundary) | 3.0 | 3.77 | 3.60 |
| `destructive-foreground` on `destructive` | 4.5 | 5.75 | 7.67 |
| `background` glyph on `attention.ink` symbol circle | 4.5 | 5.60 | 9.97 |
| `background` glyph on `danger.ink` symbol circle | 4.5 | 5.75 | 7.67 |
| `ring` on `background` (focus indicator) | 3.0 | 17.72 | 15.74 |

Notes and deliberate deviations from the legacy stylesheet:

1. **`destructive-foreground` on `destructive` passes AA at every size** (5.75:1 light, 7.67:1
   dark), so a solid destructive button is legal. The 3.18:1 figure belongs to a *different* pair —
   white text on `status-danger-solid` (`#E76A5A`). That token is a decorative bar/large-mark fill,
   so no text or glyph is ever placed on it in v1; dots, symbol circles and glyphs use `ink` and
   `background` (rules above), which are measured.
2. **`input` is stronger than the legacy quiet border** (`#E2E2E6`, 1.29:1). WCAG 1.4.11 requires
   the control boundary to reach 3:1, so the new UI takes `#7C7C84` / `#75757D`. This is a visible
   change from legacy and must be accepted in the T6.7 parity baseline.
3. The legacy `--ink-3` (`#A1A1A9`, 2.57:1) is **not** text: it is only a decorative separator,
   disabled mark or icon fill with a text alternative. Any text uses `muted-foreground`.
4. Focus is always visible: 2px `ring` with 2px offset, on `:focus-visible` only; inside a table row
   or tab the offset is `-2px`. Never remove the ring, never rely on colour alone.
5. Tinted status chips pass AA. A symbol circle carries only the glyph `?`/`!`, in `background` on
   an `ink` fill (5.60:1/5.75:1 light, 9.97:1/7.67:1 dark). No white text on a light `solid` fill at
   small sizes; `solid` is never a text or dot background.
