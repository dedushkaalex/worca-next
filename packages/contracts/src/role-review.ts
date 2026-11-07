/** Role-review validation vocabulary (V31). Mirrors the engine's role-review step
 *  (`src/shared/graph/role-review-step.mjs`): a saved `config.roleReview` names a
 *  target/sink pair and either declares its roles or picks a checklist provider,
 *  so unknown values are refused before a run ever starts. */

/** Review targets a spec may name. */
export const ROLE_REVIEW_TARGETS: readonly string[] = Object.freeze([
  "plan",
  "diff",
  "requirements",
] as const)

/** Sinks a role review may hand its findings to. */
export const ROLE_REVIEW_SINKS: readonly string[] = Object.freeze([
  "refiner",
  "implementer",
] as const)

/** How the spec's roles are chosen: declared on the node, or picked per run. */
export const ROLE_REVIEW_SOURCES: readonly string[] = Object.freeze(["declared", "picked"] as const)

/** Checklist providers a spec's `checklist` may name. */
export const ROLE_REVIEW_CHECKLISTS: readonly string[] = Object.freeze([
  "perspectives",
  "requirements",
  "coverage",
] as const)

/** The role keys each checklist provider supplies (baseline `ROLE_CHECKLISTS`
 *  `.roles()`); V31 validates `secondOpinion` against these when a spec declares
 *  no roles of its own. The key set matches `ROLE_REVIEW_CHECKLISTS`. */
export const ROLE_REVIEW_PROVIDER_ROLES: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    perspectives: Object.freeze([
      "product",
      "architect",
      "qa",
      "ux",
      "security",
      "devops",
      "release",
      "fit",
      "devil",
    ]),
    requirements: Object.freeze([
      "product",
      "architect",
      "qa",
      "ux",
      "security",
      "devops",
      "release",
    ]),
    coverage: Object.freeze(["correctness", "security", "fit", "requirements"]),
  })

/** Keys a `roleReview` spec object may carry. */
export const ROLE_REVIEW_SPEC_KEYS: readonly string[] = Object.freeze([
  "roles",
  "source",
  "target",
  "checklist",
  "sink",
  "secondOpinion",
] as const)

/** Keys a declared role object may carry. */
export const ROLE_REVIEW_ROLE_KEYS: readonly string[] = Object.freeze([
  "key",
  "label",
  "model",
  "effort",
] as const)

/** Finding ids are `key-round-n`, so a role key is 1–24 lowercase letters. */
export const ROLE_KEY_RE = /^[a-z]{1,24}$/u

export const ROLE_REVIEW_MAX_ROLES = 12
export const ROLE_REVIEW_LABEL_MAX = 60

/** The role the `coverage` checklist requires (baseline `COVERAGE_ROLE.key`). */
export const COVERAGE_ROLE_KEY = "requirements"
