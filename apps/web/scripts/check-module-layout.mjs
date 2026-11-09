#!/usr/bin/env node
// Enforces FRONTEND_STANDARD §2.1 / AGENTS.md "Frontend module layout":
// a module is a folder with index.ts + fixed subfolders (model/, ui/, lib/,
// __tests__/) — no flat component or hook files at the module root, and every
// `use-*` hook lives under model/.
//
// Usage: node check-module-layout.mjs [rootDir]
// Prints one offending module-relative path per line (empty output = clean).
import { readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const DEFAULT_ROOT = join(fileURLToPath(new URL("..", import.meta.url)), "src", "modules")
const ROOT = process.argv[2] === undefined ? DEFAULT_ROOT : process.argv[2]

const HOOK_FILE = /^use-[^/]+\.(?:ts|tsx)$/
const ALLOWED_ROOT_FILE = /^index\.ts$/

const walk = (dir) => {
  const entries = readdirSync(dir).toSorted()
  const files = []

  for (const entry of entries) {
    const path = join(dir, entry)
    const stat = statSync(path)

    if (stat.isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") {
        continue
      }

      files.push(...walk(path))

      continue
    }

    files.push(path)
  }

  return files
}

const violations = (moduleDir) => {
  const moduleRoot = moduleDir
  const offenders = []

  for (const file of walk(moduleRoot)) {
    const relativePath = relative(moduleRoot, file).split("\\").join("/")
    const segments = relativePath.split("/")
    const fileName = segments.at(-1) ?? ""

    if (segments.length === 1) {
      if (!ALLOWED_ROOT_FILE.test(fileName)) {
        offenders.push(relativePath)
      }

      continue
    }

    if (HOOK_FILE.test(fileName) && segments[0] !== "model") {
      offenders.push(relativePath)
    }
  }

  return offenders
}

const modules = readdirSync(ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("__"))
  .map((entry) => join(ROOT, entry.name))

const all = modules.flatMap((moduleDir) => violations(moduleDir))

for (const path of all) {
  console.log(path)
}

process.exitCode = all.length === 0 ? 0 : 1
