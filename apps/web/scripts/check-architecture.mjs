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
const SRC_ROOT = join(WEB_ROOT, "src")
const EFFECT_TSGO = join(REPO_ROOT, "node_modules", ".bin", "effect-tsgo")

const COMPONENT_CASE = `export function C() {
  return <div>legacy</div>
}
`

const FC_CASE = `import type * as React from "react"

export const C: React.FC = () => <div>typed</div>
`

const CLASS_COMPONENT_CASE = `import { Component } from "react"

export class C extends Component {
  render() {
    return <div>class</div>
  }
}
`

const FORWARD_REF_CASE = `import { forwardRef } from "react"

export const C = forwardRef<HTMLButtonElement, object>((props, ref) => (
  <button ref={ref} type="button" {...props} />
))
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

const COMMON_MODULE_IMPORT_CASE = `import { RunsView } from "@/modules/runs"

export const view = RunsView
`

const MOCK_SERVER_IMPORT_CASE = `import { startMockServer } from "mock-config-server"

export const start = startMockServer
`

const MOCK_RELATIVE_IMPORT_CASE = `import { MOCK_REST_CONFIGS } from "../../../mock/routes"

export const configs = MOCK_REST_CONFIGS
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
    name: "React.FC type alias",
    file: "typed-component.tsx",
    source: FC_CASE,
    expected: ["typescript/no-restricted-types"],
  },
  {
    name: "class component",
    file: "class-component.tsx",
    source: CLASS_COMPONENT_CASE,
    expected: ["react/prefer-function-component"],
  },
  {
    name: "forwardRef import",
    file: "forward-ref.tsx",
    source: FORWARD_REF_CASE,
    expected: ["no-restricted-imports"],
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
  {
    name: "common importing a module",
    dir: "common/libs",
    file: "module-import.ts",
    source: COMMON_MODULE_IMPORT_CASE,
    expected: ["no-restricted-imports"],
  },
  {
    name: "app source importing the mock server",
    file: "mock-server-import.ts",
    source: MOCK_SERVER_IMPORT_CASE,
    expected: ["no-restricted-imports"],
  },
  {
    name: "app source importing a mock module relatively",
    file: "mock-relative-import.ts",
    source: MOCK_RELATIVE_IMPORT_CASE,
    expected: ["no-restricted-imports"],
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

const fixturePath = (testCase) =>
  join(SRC_ROOT, testCase.dir ?? "pages", "__architecture_check__", testCase.file)

const writeFixture = (testCase) => {
  const path = fixturePath(testCase)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, testCase.source)

  return path
}

// ---------------------------------------------------------------------------
// Module internal layout (FRONTEND_STANDARD §2.1, AGENTS.md): a module is a
// folder with index.ts + fixed subfolders — never flat component/hook files at
// the module root, and hooks only under model/.
// ---------------------------------------------------------------------------
const MODULE_LAYOUT_ROOT = join(SRC_ROOT, "modules", "__architecture_check__")

const writeModuleFile = (relative, source) => {
  const path = join(MODULE_LAYOUT_ROOT, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, source)

  return path
}

const LAYOUT_CASES = [
  { name: "module-root component", relative: "flat/Foo.tsx", shouldFail: true },
  { name: "module-root hook", relative: "flat/use-foo.ts", shouldFail: true },
  { name: "hook outside model", relative: "nested/containers/use-foo.ts", shouldFail: true },
  { name: "model hook", relative: "nested/model/use-foo.ts", shouldFail: false },
  { name: "smart container", relative: "nested/containers/Foo.tsx", shouldFail: false },
  {
    name: "presentational component",
    relative: "nested/presentational/Foo.tsx",
    shouldFail: false,
  },
  {
    name: "escaping relative import",
    relative: "nested/lib/escape.ts",
    source: 'import { x } from "../../outside"\n',
    shouldFail: true,
  },
  { name: "lib mapper", relative: "nested/lib/to-foo.ts", shouldFail: false },
  { name: "module public API", relative: "nested/index.ts", shouldFail: false },
]

const checkModuleLayout = () => {
  for (const testCase of LAYOUT_CASES) {
    writeModuleFile(testCase.relative, testCase.source ?? "export const x = 1\n")
  }

  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./check-module-layout.mjs", import.meta.url)), MODULE_LAYOUT_ROOT],
    { encoding: "utf8", timeout: 60_000 },
  )

  rmSync(MODULE_LAYOUT_ROOT, { recursive: true, force: true })

  if (result.error) {
    throw result.error
  }

  const reported = new Set(
    result.stdout
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => line.trim()),
  )

  for (const testCase of LAYOUT_CASES) {
    const flagged = reported.has(testCase.relative)

    if (flagged === testCase.shouldFail) {
      console.log(`ok: module layout ${testCase.relative} → ${flagged ? "rejected" : "allowed"}`)
      continue
    }

    failures.push(
      `module layout ${testCase.name}: expected ${testCase.shouldFail ? "rejection" : "acceptance"} for ${testCase.relative}`,
    )
  }
}

const failures = []

try {
  for (const testCase of FAILING_CASES) {
    const diagnostics = lintFixture(writeFixture(testCase))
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

  checkModuleLayout()

  const realLayout = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./check-module-layout.mjs", import.meta.url))],
    { encoding: "utf8", timeout: 60_000 },
  )

  if (realLayout.error) {
    throw realLayout.error
  }

  if (realLayout.status === 0) {
    console.log("ok: real module layout matches FRONTEND_STANDARD §2.1")
  } else {
    failures.push(
      `module layout: real modules violate FRONTEND_STANDARD §2.1: ${
        realLayout.stdout.trim() || realLayout.stderr.trim() || `exit ${realLayout.status}`
      }`,
    )
  }

  for (const testCase of ALLOWED_CASES) {
    const diagnostics = lintFixture(writeFixture(testCase))
    const codes = diagnostics.map((diagnostic) => diagnostic.code)

    if (codes.some((code) => code.includes("no-restricted-imports"))) {
      failures.push(`${testCase.name}: public module API was rejected (${codes.join(", ")})`)
      continue
    }

    console.log(`ok: ${testCase.name} is allowed`)
  }
} finally {
  for (const testCase of [...FAILING_CASES, ...ALLOWED_CASES]) {
    rmSync(dirname(fixturePath(testCase)), { recursive: true, force: true })
  }
}

if (failures.length > 0) {
  console.error("architecture check failed:")

  for (const failure of failures) {
    console.error(`  ${failure}`)
  }

  process.exit(1)
}

console.log("architecture check: component style and FEOD boundaries are enforced")
