#!/usr/bin/env node
// Enforces the coding standard's warning policy: every lint diagnostic is an
// error, except the closed allowlist below (Effect 4 marks these APIs unstable;
// we pin the version and accept the churn).
import { spawnSync } from "node:child_process"

const ALLOWLIST = new Set(["effecttsgo(unstable-api-usage)"])

const bin =
  process.platform === "win32"
    ? "node_modules/.bin/effect-tsgo.cmd"
    : "node_modules/.bin/effect-tsgo"

const result = spawnSync(bin, ["oxlint", ".", "--format", "json"], { encoding: "utf8" })

if (result.error) {
  console.error("lint-gate: cannot run effect-tsgo oxlint:", result.error.message)
  process.exit(2)
}

let parsed

try {
  parsed = JSON.parse(result.stdout)
} catch {
  console.error("lint-gate: oxlint did not return JSON")
  console.error(result.stderr)
  process.exit(2)
}

const diagnostics = Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []
const blocking = diagnostics.filter((d) => !ALLOWLIST.has(d.code))
const allowed = diagnostics.length - blocking.length

if (allowed > 0) {
  console.log(`lint-gate: ${allowed} allowlisted diagnostic(s) — ${[...ALLOWLIST].join(", ")}`)
}

if (blocking.length > 0) {
  const byRule = new Map()

  for (const d of blocking) {
    byRule.set(d.code, (byRule.get(d.code) ?? 0) + 1)
  }

  console.error(`lint-gate: ${blocking.length} blocking diagnostic(s):`)

  for (const [rule, count] of [...byRule.entries()].toSorted((a, b) => b[1] - a[1])) {
    console.error(`  ${count}  ${rule}`)
  }

  for (const d of blocking.slice(0, 25)) {
    console.error(`  ${d.filename}:${d.labels?.[0]?.span?.line ?? "?"}  ${d.code}  ${d.message}`)
  }

  process.exit(1)
}

console.log("lint-gate: clean — no blocking diagnostics")
