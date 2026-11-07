import {
  COVERAGE_ROLE_KEY,
  ROLE_KEY_RE,
  ROLE_REVIEW_CHECKLISTS,
  ROLE_REVIEW_LABEL_MAX,
  ROLE_REVIEW_MAX_ROLES,
  ROLE_REVIEW_ROLE_KEYS,
  ROLE_REVIEW_SINKS,
  ROLE_REVIEW_SOURCES,
  ROLE_REVIEW_SPEC_KEYS,
  ROLE_REVIEW_TARGETS,
  type GraphNode,
} from "@worca-next/contracts"
import { isObject, type AddIssue } from "./types.ts"

const KNOWN_TARGETS = ROLE_REVIEW_TARGETS.join(" or ")
const KNOWN_SINKS = ROLE_REVIEW_SINKS.join(" or ")
const KNOWN_CHECKLISTS = ROLE_REVIEW_CHECKLISTS.join(", ")
const KNOWN_SPEC_KEYS = ROLE_REVIEW_SPEC_KEYS.join(", ")
const KNOWN_ROLE_KEYS = ROLE_REVIEW_ROLE_KEYS.join(", ")

/** The role keys each checklist provider supplies (baseline `ROLE_CHECKLISTS`
 *  `.roles()`): a spec that omits `roles` validates `secondOpinion` against these. */
const PROVIDER_ROLE_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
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

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value)

/** Baseline quoting: strings truncate to 64 chars, everything else JSON-encodes. */
const quote = (value: unknown): string => {
  const shown = typeof value === "string" ? value.slice(0, 64) : value

  return JSON.stringify(shown) ?? "undefined"
}

const specKeyIssues = (spec: Readonly<Record<string, unknown>>): string[] => {
  const issues: string[] = []

  for (const key of Object.keys(spec)) {
    if (!ROLE_REVIEW_SPEC_KEYS.includes(key)) {
      issues.push(`roleReview.${key.slice(0, 32)} is unknown (known: ${KNOWN_SPEC_KEYS})`)
    }
  }

  return issues
}

const targetIssues = (target: unknown): string[] => {
  if (target === undefined) {
    return [`roleReview.target is required (${KNOWN_TARGETS})`]
  }

  if (typeof target === "string" && ROLE_REVIEW_TARGETS.includes(target)) {
    return []
  }

  return [`roleReview.target ${quote(target)} is not supported yet (${KNOWN_TARGETS})`]
}

const sinkIssues = (sink: unknown): string[] => {
  if (typeof sink === "string" && ROLE_REVIEW_SINKS.includes(sink)) {
    return []
  }

  if (sink === undefined) {
    return [`roleReview.sink is required (${KNOWN_SINKS})`]
  }

  return [`roleReview.sink ${quote(sink)} is not supported yet (${KNOWN_SINKS})`]
}

const sourceIssues = (source: unknown): string[] => {
  if (
    source === undefined ||
    (typeof source === "string" && ROLE_REVIEW_SOURCES.includes(source))
  ) {
    return []
  }

  return [`roleReview.source ${quote(source)} must be declared or picked`]
}

const checklistIssues = (checklist: unknown): string[] => {
  if (
    checklist === undefined ||
    (typeof checklist === "string" && ROLE_REVIEW_CHECKLISTS.includes(checklist))
  ) {
    return []
  }

  return [`roleReview.checklist ${quote(checklist)} is unknown (known: ${KNOWN_CHECKLISTS})`]
}

const roleKeyIssues = (key: unknown, at: string, seen: Set<string>): string[] => {
  if (typeof key !== "string" || !ROLE_KEY_RE.test(key)) {
    return [`${at}.key ${quote(key)} must be 1–24 lowercase letters`]
  }

  if (seen.has(key)) {
    return [`${at}.key ${quote(key)} is declared twice`]
  }

  seen.add(key)

  return []
}

const roleLabelIssues = (label: unknown, at: string): string[] => {
  if (typeof label === "string" && label.trim() !== "" && label.length <= ROLE_REVIEW_LABEL_MAX) {
    return []
  }

  return [`${at}.label must be 1–${ROLE_REVIEW_LABEL_MAX} characters`]
}

const roleStringIssues = (role: Readonly<Record<string, unknown>>, at: string): string[] => {
  const issues: string[] = []

  for (const name of ["model", "effort"]) {
    const value = role[name]

    if (value !== undefined && typeof value !== "string") {
      issues.push(`${at}.${name} must be a string`)
    }
  }

  return issues
}

const roleEntryIssues = (role: unknown, index: number, seen: Set<string>): string[] => {
  const at = `roleReview.roles[${index}]`

  if (!isObject(role)) {
    return [`${at} must be an object`]
  }

  const issues: string[] = []

  for (const key of Object.keys(role)) {
    if (!ROLE_REVIEW_ROLE_KEYS.includes(key)) {
      issues.push(`${at}.${key.slice(0, 32)} is unknown (known: ${KNOWN_ROLE_KEYS})`)
    }
  }

  issues.push(
    ...roleKeyIssues(role.key, at, seen),
    ...roleLabelIssues(role.label, at),
    ...roleStringIssues(role, at),
  )

  return issues
}

interface RoleListReport {
  readonly issues: string[]
  readonly keys: readonly unknown[]
}

const roleListIssues = (roles: readonly unknown[]): RoleListReport => {
  const seen = new Set<string>()
  const issues: string[] = []
  const keys: unknown[] = []

  roles.forEach((role, index) => {
    issues.push(...roleEntryIssues(role, index, seen))

    if (isObject(role)) {
      keys.push(role.key)
    }
  })

  return { issues, keys }
}

const coverageIssues = (checklist: unknown, keys: readonly unknown[]): string[] => {
  if (checklist !== "coverage" || keys.includes(COVERAGE_ROLE_KEY)) {
    return []
  }

  return [
    `roleReview.roles needs a role with key "${COVERAGE_ROLE_KEY}" for the coverage checklist`,
  ]
}

const secondOpinionIssues = (secondOpinion: unknown, keys: readonly unknown[]): string[] => {
  if (secondOpinion === undefined) {
    return []
  }

  if (typeof secondOpinion === "string" && keys.includes(secondOpinion)) {
    return []
  }

  return [
    `roleReview.secondOpinion ${quote(secondOpinion)} names no role of this review (roles: ${keys.join(", ")})`,
  ]
}

const providerKeysOf = (checklist: unknown): readonly string[] | undefined =>
  typeof checklist === "string" && Object.hasOwn(PROVIDER_ROLE_KEYS, checklist)
    ? PROVIDER_ROLE_KEYS[checklist]
    : undefined

/** A spec's declared roles, or the provider's when a checklist supplies them
 *  (the provider case validates `secondOpinion` against the provider's roles). */
const rolesIssues = (spec: Readonly<Record<string, unknown>>): string[] => {
  const roles = spec.roles

  if (roles === undefined) {
    if (spec.checklist === undefined) {
      return ["roleReview.roles is required without a checklist provider"]
    }

    const keys = providerKeysOf(spec.checklist)

    return keys === undefined ? [] : secondOpinionIssues(spec.secondOpinion, keys)
  }

  if (!isList(roles) || roles.length === 0 || roles.length > ROLE_REVIEW_MAX_ROLES) {
    return [`roleReview.roles must be a list of 1–${ROLE_REVIEW_MAX_ROLES} roles`]
  }

  const report = roleListIssues(roles)

  return [
    ...report.issues,
    ...coverageIssues(spec.checklist, report.keys),
    ...secondOpinionIssues(spec.secondOpinion, report.keys),
  ]
}

/** Baseline `roleReviewIssues`: one message per problem with the raw spec. */
const roleReviewIssues = (spec: unknown): string[] => {
  if (spec === undefined || spec === true) {
    return []
  }

  if (!isObject(spec)) {
    return ["roleReview must be true or an object"]
  }

  return [
    ...specKeyIssues(spec),
    ...targetIssues(spec.target),
    ...sinkIssues(spec.sink),
    ...sourceIssues(spec.source),
    ...checklistIssues(spec.checklist),
    ...rolesIssues(spec),
  ]
}

/** Baseline `roleReviewOf(config) !== null`: legacy `true`, or an object with no
 *  issues — the predicate V29 uses for "this member runs role reviews". */
export const hasValidRoleReview = (
  config: Readonly<Record<string, unknown>> | undefined,
): boolean => {
  const spec = config?.roleReview

  if (spec === true) {
    return true
  }

  return isObject(spec) && roleReviewIssues(spec).length === 0
}

/** V31: a malformed `config.roleReview` refuses the graph before any run. */
export const checkRoleReview = (input: { nodes: readonly GraphNode[] }, add: AddIssue): void => {
  for (const node of input.nodes) {
    if (node.kind !== "agent") {
      continue
    }

    for (const issue of roleReviewIssues(node.config?.roleReview)) {
      add("V31", `node '${node.id}': ${issue}`, { nodeId: node.id })
    }
  }
}
