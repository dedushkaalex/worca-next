/** Role-review validation vocabulary (V31). Mirrors the engine's role-review step
 *  (`src/shared/graph/role-review-step.mjs`): a saved `config.roleReview` names a
 *  target/sink pair and either declares its roles or picks a checklist provider,
 *  so unknown values are refused before a run ever starts. */

/** Review targets a spec may name. */
export const ROLE_REVIEW_TARGETS: ReadonlySet<string> = Object.freeze(
  new Set(["plan", "diff", "requirements"]),
)

/** Sinks a role review may hand its findings to. */
export const ROLE_REVIEW_SINKS: ReadonlySet<string> = Object.freeze(
  new Set(["refiner", "implementer"]),
)

/** How the spec's roles are chosen: declared on the node, or picked per run. */
export const ROLE_REVIEW_SOURCES: ReadonlySet<string> = Object.freeze(
  new Set(["declared", "picked"]),
)

/** Checklist providers a spec's `checklist` may name. */
export const ROLE_REVIEW_CHECKLISTS: ReadonlySet<string> = Object.freeze(
  new Set(["perspectives", "requirements", "coverage"]),
)

/** Keys a `roleReview` spec object may carry. */
export const SPEC_KEYS: ReadonlySet<string> = Object.freeze(
  new Set(["roles", "source", "target", "checklist", "sink", "secondOpinion"]),
)

/** Keys a declared role object may carry. */
export const ROLE_KEYS: ReadonlySet<string> = Object.freeze(
  new Set(["key", "label", "model", "effort"]),
)

/** Finding ids are `key-round-n`, so a role key is 1–24 lowercase letters. */
export const ROLE_KEY_RE = /^[a-z]{1,24}$/u

export const MAX_ROLES = 12
export const LABEL_MAX = 60

/** The role the `coverage` checklist requires (baseline `COVERAGE_ROLE.key`). */
export const COVERAGE_ROLE_KEY = "requirements"
