#!/usr/bin/env node
// Proves that the two lint guarantees of the React frontend actually fire:
// the component style (arrow functions, no FC aliases) and the FEOD layer
// boundaries. Runs oxlint over throwaway fixtures and asserts the reported
// rule ids, so a config regression fails the web test suite instead of
// silently weakening review.
import { spawnSync } from "node:child_process"
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const WEB_ROOT = fileURLToPath(new URL("..", import.meta.url))
const REPO_ROOT = join(WEB_ROOT, "..", "..")
const FIXTURE_ROOT = join(WEB_ROOT, "src", "pages", "__architecture_check__")
const EFFECT_TSGO = join(REPO_ROOT, "node_modules", ".bin", "effect-tsgo")

const COMPONENT_CASE = `import { useState } from "react"

export function LegacyComponent() {
  const [value] = useState(0)
  return <div>{value}</div>
}
`

const FC_CASE = `import type { FC } from "react"

export const TypedComponent: FC = () => <div>typed</div>
`

const DEEP_MODULE_IMPORT_CASE = `import { RunCard } from "@/modules/runs/ui/RunCard"

export const leaked = RunCard
`

const PUBLIC_MODULE_IMPORT_CASE = `import { RunsView } from "@/modules/runs"

export const view = RunsView
`

const RELATIVE_PARENT_IMPORT_CASE = `import { ROUTES } from "../runs/RunsPage"

export const route = ROUTES
`

const FETCH_OUTSIDE_HTTP_CASE = `export const load = async (): Promise<unknown> => fetch("/api/runs")
`

// Each failure case must produce at least one of the listed rule ids. A rule
// may report under either the `plugin/rule` or `plugin(rule)` spelling, so the
// check normalizes the code before comparing.
const FAILING_CASES = [
  {
    name: "function declaration component",
    file: "legacy-component.tsx",
    source: COMPONENT_CASE,
    expected: ["react/function-component-definition"],
  },
  {
    name: "FC type alias",
    file: "typed-component.tsx",
    source: FC_CASE,
    expected: ["no-restricted-imports", "typescript/no-restricted-types"],
  },
  {
    name: "deep module import",
    file: "deep-module-import.ts",
    source: DEEP_MODULE_IMPORT_CASE,
    expected: ["no-restricted-imports"],
  },
  {
    name: "relative parent import",
    file: "relative-parent-import.ts",
    source: RELATIVE_PARENT_IMPORT_CASE,
    expected: ["import/no-relative-parent-imports"],
  },
  {
    name: "fetch outside modules/http",
    file: "fetch-outside-http.ts",
    source: FETCH_OUTSIDE_HTTP_CASE,
    expected: ["no-restricted-globals"],
  },
]

const ALLOWED_CASES = [
  {
    name: "module public API import",
    file: "public-module-import.ts",
    source: PUBLIC_MODULE_IMPORT_CASE,
  },
]

const normalizeCode = (code) => code.replaceAll("(", "/").replaceAll(")", "")

const lintFixture = (file) => {
  const result = spawnSync(EFFECT_TSGO, ["oxlint", "--format=json", "--no-ignore", file], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60_000,
  })

  if (result.error) {
    throw result.error
  }

  let parsed

  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    throw new Error(`oxlint did not return JSON for ${file}:\n${result.stdout}\n${result.stderr}`)
  }

  return (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map((diagnostic) => ({
    code: normalizeCode(diagnostic.code ?? ""),
    message: diagnostic.message ?? "",
  }))
}

const writeFixture = (file, source) => {
  const path = join(FIXTURE_ROOT, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, source)

  return path
}

const failures = []

try {
  for (const testCase of FAILING_CASES) {
    const diagnostics = lintFixture(writeFixture(testCase.file, testCase.source))
    const codes = diagnostics.map((diagnostic) => diagnostic.code)

    const matched = testCase.expected.filter((expected) =>
      codes.some((code) => code.includes(expected)),
    )

    if (matched.length === 0) {
      const reported = codes.length === 0 ? "no diagnostics" : codes.join(", ")

      failures.push(
        `${testCase.name}: expected one of ${testCase.expected.join(", ")}, got ${reported}`,
      )

      continue
    }

    console.log(`ok: ${testCase.name} → ${matched.join(", ")}`)
  }

  for (const testCase of ALLOWED_CASES) {
    const diagnostics = lintFixture(writeFixture(testCase.file, testCase.source))
    const codes = diagnostics.map((diagnostic) => diagnostic.code)

    if (codes.includes("no-restricted-imports")) {
      failures.push(`${testCase.name}: public module API was rejected (${codes.join(", ")})`)
      continue
    }

    console.log(`ok: ${testCase.name} is allowed`)
  }
} finally {
  rmSync(FIXTURE_ROOT, { recursive: true, force: true })
}

if (failures.length > 0) {
  console.error("architecture check failed:")

  for (const failure of failures) {
    console.error(`  ${failure}`)
  }

  process.exit(1)
}

console.log("architecture check: component style and FEOD boundaries are enforced")
