/** Session vocabulary (spec §4, 05 §2.1): 2–4 consecutive agent cards
 *  run as sub-agents of ONE harness session. Membership is
 *  `node.config.session` (an id minted with mintId('s_', taken)); the optional,
 *  sparse settings live in `template.sessions[sid]`. Mirrors the baseline's
 *  `constants.mjs` so the validator, canvas and runtime read one copy. */

/** Minted session ids are `s_` + 8 base36 characters. */
export const SESSION_ID_RE = /^s_[0-9a-z]{8}$/u

/** How a session's steps run: sub-agents of the host, or one shared conversation. */
export const SESSION_MODES: readonly string[] = Object.freeze(["subagents", "shared"] as const)

export const SESSION_MIN_MEMBERS = 2
export const MAX_SESSION_MEMBERS = 4
export const SESSION_LABEL_MAX = 60

/** The settings `template.sessions[sid]` may carry (V17 warns on anything else). */
export const SESSION_SETTING_KEYS: readonly string[] = Object.freeze([
  "label",
  "mode",
  "hostModel",
  "hostEffort",
] as const)
