import { Schema } from "effect"

/** Session vocabulary (spec §4, 05 §2.1): 2–4 consecutive agent cards
 *  run as sub-agents of ONE harness session. Membership is
 *  `node.config.session` (an id minted with mintId('s_', taken)); the optional,
 *  sparse settings live in `template.sessions[sid]`. Mirrors the baseline's
 *  `constants.mjs` so the validator, canvas and runtime read one copy. */

/** Minted session ids are `s_` + 8 base36 characters. */
export const SESSION_ID_RE = /^s_[0-9a-z]{8}$/u

/** How a session's steps run: sub-agents of the host, or one shared conversation.
 *  The private tuple exists so `SessionSettingsSchema` can carry the union in its
 *  TYPE; the exported vocabulary stays `readonly string[]` for the raw validators. */
const SESSION_MODE_VALUES = ["subagents", "shared"] as const
export const SESSION_MODES: readonly string[] = Object.freeze(SESSION_MODE_VALUES)

export const SESSION_MIN_MEMBERS = 2
export const MAX_SESSION_MEMBERS = 4
export const SESSION_LABEL_MAX = 60

/** Characters a session label may not carry (baseline `CONTROL_RE`): C0/C1
 *  controls plus the line and paragraph separators. */
export const SESSION_LABEL_CONTROL_RE =
  // eslint-disable-next-line no-control-regex -- the baseline CONTROL_RE is the contract here
  new RegExp("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]", "u")

/** The settings `template.sessions[sid]` may carry (V17 warns on anything else). */
export const SESSION_SETTING_KEYS: readonly string[] = Object.freeze([
  "label",
  "mode",
  "hostModel",
  "hostEffort",
] as const)

/** The four settings a sparse `template.sessions[sid]` entry may carry. */
const SessionSettingsFields = Schema.Struct({
  label: Schema.optional(Schema.String),
  mode: Schema.optional(Schema.Literals(SESSION_MODE_VALUES)),
  hostModel: Schema.optional(Schema.String),
  hostEffort: Schema.optional(Schema.String),
})

/** One sparse `template.sessions[sid]` entry (spec §4). Unknown setting keys
 *  survive decode through the record rest — V17 warns about them, never strips
 *  them, and the canonical writer must keep them. The label length/control limits
 *  and the non-empty host fields are deliberately NOT decode rules: V30 owns them
 *  on the RAW map (baseline accepts the template, then rejects the value), while
 *  `mode` is the one setting whose value set the contract TYPE carries. */
export const SessionSettingsSchema = Schema.StructWithRest(SessionSettingsFields, [
  Schema.Record(Schema.String, Schema.Unknown),
])

export type SessionSettings = Schema.Schema.Type<typeof SessionSettingsSchema>
