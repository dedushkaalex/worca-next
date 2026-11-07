import { describe, expect, it } from "vitest"
import { ROLE_REVIEW_PROVIDER_ROLES, type GraphNode } from "@worca-next/contracts"
import { checkRoleReview, hasValidRoleReview } from "../role-review-rules.ts"
import { addIssue } from "../rules.ts"
import type { Issue } from "../types.ts"

const role = (key: string, label: string): Record<string, unknown> => ({ key, label })

const spec = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  target: "plan",
  sink: "refiner",
  roles: [role("reviewer", "Reviewer")],
  ...overrides,
})

const node = (id: string, roleReview?: unknown): GraphNode => ({
  id,
  kind: "agent",
  x: 0,
  y: 0,
  config: roleReview === undefined ? {} : { roleReview },
})

const collect = (nodes: readonly GraphNode[]): Issue[] => {
  const issues: Issue[] = []

  checkRoleReview({ nodes }, addIssue(issues))

  return issues
}

const messages = (nodes: readonly GraphNode[]): string[] => {
  const issues = collect(nodes)

  return issues.map((issue) => issue.message)
}

const wrapped = (id: string, message: string): string => `node '${id}': ${message}`

/** The provider role list the baseline prints, straight from the contracts. */
const rolesOf = (checklist: string): string =>
  (ROLE_REVIEW_PROVIDER_ROLES[checklist] ?? []).join(", ")

describe("checkRoleReview (V31)", () => {
  it("accepts an absent, true or well-formed roleReview", () => {
    const nodes = [node("n_plain"), node("n_true", true), node("n_spec", spec())]

    expect(collect(nodes)).toEqual([])
  })

  it("rejects a roleReview that is neither true nor an object", () => {
    const issues = collect([node("n_false", false), node("n_text", "plan")])

    expect(issues).toEqual([
      {
        code: "V31",
        message: wrapped("n_false", "roleReview must be true or an object"),
        nodeId: "n_false",
      },
      {
        code: "V31",
        message: wrapped("n_text", "roleReview must be true or an object"),
        nodeId: "n_text",
      },
    ])
  })

  it("reports unknown spec keys", () => {
    const issues = messages([node("n_review", spec({ mystery: 1 }))])

    expect(issues).toEqual([
      wrapped(
        "n_review",
        "roleReview.mystery is unknown (known: roles, source, target, checklist, sink, secondOpinion)",
      ),
    ])
  })

  it("requires a known review target", () => {
    const missing = messages([
      node("n_a", { roles: [role("reviewer", "Reviewer")], sink: "refiner" }),
    ])
    const bad = messages([node("n_b", spec({ target: "everything" }))])

    expect(missing).toEqual([
      wrapped("n_a", "roleReview.target is required (plan or diff or requirements)"),
    ])
    expect(bad).toEqual([
      wrapped(
        "n_b",
        'roleReview.target "everything" is not supported yet (plan or diff or requirements)',
      ),
    ])
  })

  it("requires a known findings sink", () => {
    const missing = messages([
      node("n_a", { roles: [role("reviewer", "Reviewer")], target: "plan" }),
    ])
    const bad = messages([node("n_b", spec({ sink: "nobody" }))])

    expect(missing).toEqual([
      wrapped("n_a", "roleReview.sink is required (refiner or implementer)"),
    ])
    expect(bad).toEqual([
      wrapped("n_b", 'roleReview.sink "nobody" is not supported yet (refiner or implementer)'),
    ])
  })

  it("rejects an unknown source or checklist", () => {
    const issues = messages([
      node("n_src", spec({ source: "guess" })),
      node("n_list", spec({ checklist: "none" })),
    ])

    expect(issues).toEqual([
      wrapped("n_src", 'roleReview.source "guess" must be declared or picked'),
      wrapped(
        "n_list",
        'roleReview.checklist "none" is unknown (known: perspectives, requirements, coverage)',
      ),
    ])
  })

  it("accepts a source and a checklist provider", () => {
    const issues = collect([node("n_ok", spec({ source: "picked", checklist: "perspectives" }))])

    expect(issues).toEqual([])
  })

  it("requires declared roles without a checklist provider", () => {
    const issues = messages([node("n_none", { target: "plan", sink: "refiner" })])

    expect(issues).toEqual([
      wrapped("n_none", "roleReview.roles is required without a checklist provider"),
    ])
  })

  it("validates secondOpinion against a checklist provider's roles", () => {
    const perspectives = { target: "plan", sink: "refiner", checklist: "perspectives" }
    const coverage = { target: "diff", sink: "implementer", checklist: "coverage" }
    const bad = messages([
      node("n_p", { ...perspectives, secondOpinion: "nobody" }),
      node("n_c", { ...coverage, secondOpinion: "product" }),
    ])
    const good = collect([
      node("n_ok", { ...perspectives, secondOpinion: "qa" }),
      node("n_cov_ok", { ...coverage, secondOpinion: "requirements" }),
    ])

    expect(bad).toEqual([
      wrapped(
        "n_p",
        `roleReview.secondOpinion "nobody" names no role of this review (roles: ${rolesOf("perspectives")})`,
      ),
      wrapped(
        "n_c",
        `roleReview.secondOpinion "product" names no role of this review (roles: ${rolesOf("coverage")})`,
      ),
    ])
    expect(good).toEqual([])
  })

  it("coerces a checklist array to the provider key (baseline property-key coercion)", () => {
    const issues = collect([
      node("n_arr", {
        target: "plan",
        sink: "refiner",
        checklist: ["perspectives"],
        secondOpinion: "nobody",
      }),
    ])

    expect(issues).toEqual([
      {
        code: "V31",
        message: wrapped(
          "n_arr",
          `roleReview.secondOpinion "nobody" names no role of this review (roles: ${rolesOf("perspectives")})`,
        ),
        nodeId: "n_arr",
      },
    ])
  })

  it("reports a checklist that names no provider", () => {
    const issues = messages([
      node("n_unknown", { target: "plan", sink: "refiner", checklist: ["nope"] }),
    ])

    expect(issues).toEqual([
      wrapped(
        "n_unknown",
        'roleReview.checklist ["nope"] is unknown (known: perspectives, requirements, coverage)',
      ),
    ])
  })

  it("treats only a clean or legacy roleReview as valid (V29's predicate)", () => {
    expect(hasValidRoleReview({ roleReview: true })).toBe(true)
    expect(hasValidRoleReview({ roleReview: spec() })).toBe(true)
    expect(hasValidRoleReview({})).toBe(false)
    expect(hasValidRoleReview({ roleReview: { target: "x" } })).toBe(false)
    expect(hasValidRoleReview({ roleReview: "plan" })).toBe(false)
  })

  it("requires a list of 1–12 declared roles", () => {
    const roles = Array.from({ length: 13 }, (_, index) =>
      role(String.fromCodePoint(97 + index), "R"),
    )
    const issues = messages([
      node("n_empty", spec({ roles: [] })),
      node("n_many", spec({ roles })),
      node("n_str", spec({ roles: "reviewers" })),
    ])

    expect(issues).toEqual([
      wrapped("n_empty", "roleReview.roles must be a list of 1–12 roles"),
      wrapped("n_many", "roleReview.roles must be a list of 1–12 roles"),
      wrapped("n_str", "roleReview.roles must be a list of 1–12 roles"),
    ])
  })

  it("validates declared role keys", () => {
    const roles = [
      { key: "Bad Key", label: "Bad" },
      { key: "ok", label: "Ok", extra: true },
      { key: "ok", label: "Again" },
      { key: "missing" },
    ]
    const issues = messages([node("n_keys", spec({ roles }))])

    expect(issues).toEqual([
      wrapped("n_keys", 'roleReview.roles[0].key "Bad Key" must be 1–24 lowercase letters'),
      wrapped("n_keys", "roleReview.roles[1].extra is unknown (known: key, label, model, effort)"),
      wrapped("n_keys", 'roleReview.roles[2].key "ok" is declared twice'),
      wrapped("n_keys", "roleReview.roles[3].label must be 1–60 characters"),
    ])
  })

  it("validates role labels and string model/effort", () => {
    const roles = [
      { key: "a", label: "" },
      { key: "b", label: "x".repeat(61) },
      { key: "c", label: "C", model: 5, effort: null },
    ]
    const issues = messages([node("n_fields", spec({ roles }))])

    expect(issues).toEqual([
      wrapped("n_fields", "roleReview.roles[0].label must be 1–60 characters"),
      wrapped("n_fields", "roleReview.roles[1].label must be 1–60 characters"),
      wrapped("n_fields", "roleReview.roles[2].model must be a string"),
      wrapped("n_fields", "roleReview.roles[2].effort must be a string"),
    ])
  })

  it("requires the coverage role when the coverage checklist is used", () => {
    const coverageRole = role("requirements", "Requirements")
    const missing = messages([node("n_cov", spec({ checklist: "coverage" }))])
    const withRole = collect([node("n_ok", spec({ checklist: "coverage", roles: [coverageRole] }))])

    expect(missing).toEqual([
      wrapped(
        "n_cov",
        'roleReview.roles needs a role with key "requirements" for the coverage checklist',
      ),
    ])
    expect(withRole).toEqual([])
  })

  it("requires secondOpinion to name a declared role", () => {
    const bad = messages([node("n_so", spec({ secondOpinion: "nobody" }))])
    const good = collect([node("n_ok", spec({ secondOpinion: "reviewer" }))])

    expect(bad).toEqual([
      wrapped(
        "n_so",
        'roleReview.secondOpinion "nobody" names no role of this review (roles: reviewer)',
      ),
    ])
    expect(good).toEqual([])
  })

  it("coerces a checklist array to the provider key (baseline property-key coercion)", () => {
    const issues = collect([
      node("n_arr", {
        target: "plan",
        sink: "refiner",
        checklist: ["perspectives"],
        secondOpinion: "nobody",
      }),
    ])

    expect(issues).toEqual([
      {
        code: "V31",
        message: wrapped(
          "n_arr",
          `roleReview.secondOpinion "nobody" names no role of this review (roles: ${rolesOf("perspectives")})`,
        ),
        nodeId: "n_arr",
      },
    ])
  })

  it("reports a checklist that names no provider", () => {
    const issues = messages([
      node("n_unknown", { target: "plan", sink: "refiner", checklist: ["nope"] }),
    ])

    expect(issues).toEqual([
      wrapped(
        "n_unknown",
        'roleReview.checklist ["nope"] is unknown (known: perspectives, requirements, coverage)',
      ),
    ])
  })

  it("treats only a clean or legacy roleReview as valid (V29's predicate)", () => {
    expect(hasValidRoleReview({ roleReview: true })).toBe(true)
    expect(hasValidRoleReview({ roleReview: spec() })).toBe(true)
    expect(hasValidRoleReview({})).toBe(false)
    expect(hasValidRoleReview({ roleReview: { target: "x" } })).toBe(false)
    expect(hasValidRoleReview({ roleReview: "plan" })).toBe(false)
  })

  it("checks agent nodes only", () => {
    expect(
      collect([{ id: "n_task", kind: "task", x: 0, y: 0, config: { roleReview: false } }]),
    ).toEqual([])
  })
})
