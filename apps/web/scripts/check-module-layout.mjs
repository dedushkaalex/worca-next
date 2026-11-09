#!/usr/bin/env node
// Enforces FRONTEND_STANDARD §2.1 / AGENTS.md "Frontend module layout":
// a module is a folder with index.ts + fixed subfolders (model/, containers/,
// presentational/, lib/, __tests__/) — no flat component or hook files at the
// module root, every `use-*` hook lives under model/, and relative imports may
// not escape the module boundary.
//
// Usage: node check-module-layout.mjs [rootDir]
// Prints one offending path per line (empty output = clean).
import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const DEFAULT_ROOT = join(fileURLToPath(new URL("..", import.meta.url)), "src", "modules")
const ROOT = process.argv[2] ?? DEFAULT_ROOT

const HOOK_FILE = /^use-[^/]+\.(?:ts|tsx)$/u
const ALLOWED_ROOT_FILE = /^index\.ts$/u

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

const hasEscapingImport = (file, moduleRoot) => {
  const source = readFileSync(file, "utf8")

  for (const match of source.matchAll(/from\s+"(\.[^"]*)"/gu)) {
    const target = resolve(dirname(file), match[1])

    if (target !== moduleRoot && !target.startsWith(`${moduleRoot}/`)) {
      return true
    }
  }

  return false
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
        offenders.push(relative(ROOT, file).split("\\").join("/"))
      }

      continue
    }

    if (HOOK_FILE.test(fileName) && segments[0] !== "model") {
      offenders.push(relative(ROOT, file).split("\\").join("/"))
    }

    // The mandated folders require intra-module `../` imports; the lint rule
    // is relaxed for modules, so the boundary is enforced here instead.
    if (hasEscapingImport(file, moduleRoot)) {
      offenders.push(relative(ROOT, file).split("\\").join("/"))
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
