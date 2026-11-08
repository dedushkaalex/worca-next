import { Schema } from "effect"

/** Ask-form vocabulary (baseline `src/shared/forms/form-def.mjs` + `catalog.mjs`):
 *  the shape gate for one agent sidecar's `ask` block. The executable parts of
 *  gate 1 (widget catalog pairing, data-schema dialect, auto-answer feasibility)
 *  stay with the port-editor/ask UI tickets; this contract carries the shape and
 *  the block limits the normalizer enforces. */

/** Form ids are kebab-case keys into `ask.forms`. */
export const FORM_ID_RE = /^[a-z][a-z0-9-]{0,47}$/u
/** Where a form may render: any surface, or the web composer only. */
export const FORM_SURFACES = ["any", "web"] as const
/** Baseline `MAX_TITLE`: the form title is one line, 1–120 UTF-16 units. */
export const FORM_TITLE_MAX = 120

/** The SIDECAR-BLOCK limits `normalizeAskBlock` enforces (byte/depth limits guard
 *  the stack and the stored ask, so they are contract data, not magic numbers).
 *  The baseline `catalog.mjs` ASK_LIMITS also carries per-ASK runtime limits
 *  (`filesPerAsk`, `fileBytes`, `askBytes`, `dataBytes`); those belong to the
 *  ask-UI/runtime tickets and live there, not in this sidecar contract. */
export const ASK_BLOCK_LIMITS = Object.freeze({
  formsPerAgent: 8,
  askBlockBytes: 65536,
  maxJsonDepth: 256,
})

/** Every `data`/`answer` schema must be a JSON-Schema object; unknown nested
 *  keys are preserved exactly like the baseline (it never rewrites them). */
const FormObjectSchema = Schema.StructWithRest(Schema.Struct({ type: Schema.Literal("object") }), [
  Schema.Record(Schema.String, Schema.Unknown),
])

/** Baseline raw rule: `Number.isInteger(version) && version >= 1`. Deliberately
 *  NOT `Schema.Int` — that is safe-integer bounded, while a JSON sidecar's
 *  integer is not, and the raw gate must accept exactly what the baseline does. */
const PositiveIntSchema = Schema.Finite.pipe(
  Schema.check(Schema.makeFilter((version: number) => Number.isInteger(version) && version >= 1)),
)

const FormTitleSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((title: string) => title.trim() !== "" && title.length <= FORM_TITLE_MAX),
  ),
)

/** One form definition: `version`, `title`, `surface`, the `data`/`answer`
 *  schemas, the non-empty `layout`, and the `example` data every form ships. */
const FormDefFields = Schema.Struct({
  version: PositiveIntSchema,
  title: FormTitleSchema,
  surface: Schema.optional(Schema.Literals(FORM_SURFACES)),
  data: FormObjectSchema,
  answer: FormObjectSchema,
  layout: Schema.NonEmptyArray(Schema.Unknown),
  example: Schema.Record(Schema.String, Schema.Unknown),
})

export const FormDefSchema = Schema.StructWithRest(FormDefFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])

/** The sidecar `ask` block: a map of form id → definition. Unknown block keys
 *  are preserved (the normalizer keeps them alongside `forms`) — the block is
 *  the agent's own namespace and a future key must not be stripped. */
export const AskFormsSchema = Schema.StructWithRest(
  Schema.Struct({
    forms: Schema.Record(Schema.String, FormDefSchema),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

export type FormDef = Schema.Schema.Type<typeof FormDefSchema>
export type AskForms = Schema.Schema.Type<typeof AskFormsSchema>
