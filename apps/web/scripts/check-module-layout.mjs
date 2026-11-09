#!/usr/bin/env node
// Enforces FRONTEND_STANDARD §2.1 / AGENTS.md "Frontend module layout":
// a module is a folder with index.ts + fixed subfolders (model/, containers/,
// presentational/, lib/, __tests__/) — no flat files at the module root, hooks
// only under model/, .tsx files only under containers/ or presentational/.
// Intra-module `../` imports are allowed (the lint rule is relaxed for modules),
// so this checker enforces the module boundary, the folder allow-list and the
// direction rules (`presentational/` and `lib/` never import model/containers,
// `lib/` never imports React).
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
const FOLDERS = new Set(["model", "containers", "presentational", "lib"])

const IMPORT_PATTERNS = [
  // static import/export-from, including multi-line import lists
  /\bfrom\s*["']([^"']+)["']/gu,
  // side-effect import "..." at the start of a line
  /^\s*import\s*["']([^"']+)["']/gmu,
  // dynamic import("...")
  /\bimport\(\s*["']([^"']+)["']\s*\)/gu,
]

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

const importSpecifiers = (file) => {
  const source = readFileSync(file, "utf8")
  const specifiers = []

  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      specifiers.push(match[1])
    }
  }

  return specifiers
}

const relativeTarget = (file, specifier) => {
  if (!specifier.startsWith(".")) {
    return null
  }

  return resolve(dirname(file), specifier)
}

const norm = (value) => value.split("\\").join("/")

const isInside = (target, root) =>
  norm(target) === norm(root) || norm(target).startsWith(`${norm(root)}/`)

const escapesModule = (file, specifier, moduleRoot) => {
  const target = relativeTarget(file, specifier)

  return target !== null && !isInside(target, moduleRoot)
}

// oxlint-disable-next-line max-params -- four coordinates make the rule readable
const importsFolder = (file, specifier, moduleRoot, folder) => {
  const target = relativeTarget(file, specifier)

  return target !== null && norm(target).startsWith(`${norm(join(moduleRoot, folder))}/`)
}

// oxlint-disable-next-line complexity, max-statements -- one pass over every layout rule
const violations = (moduleDir) => {
  const moduleRoot = moduleDir
  const offenders = new Set()

  for (const file of walk(moduleRoot)) {
    const relativePath = relative(moduleRoot, file).split("\\").join("/")
    const segments = relativePath.split("/")
    const fileName = segments.at(-1) ?? ""
    const folder = segments.length === 1 ? null : segments[0]

    const report = () => {
      offenders.add(relative(ROOT, file).split("\\").join("/"))
    }

    if (segments.length === 1) {
      if (!ALLOWED_ROOT_FILE.test(fileName)) {
        report()
      }
    } else if (folder !== null && !FOLDERS.has(folder)) {
      report()
    }

    if (HOOK_FILE.test(fileName) && folder !== "model") {
      report()
    }

    if (fileName.endsWith(".tsx") && folder !== "containers" && folder !== "presentational") {
      report()
    }

    const specifiers = importSpecifiers(file)

    if (specifiers.some((specifier) => escapesModule(file, specifier, moduleRoot))) {
      report()
    }

    if (
      folder === "presentational" &&
      specifiers.some(
        (specifier) =>
          // oxlint-disable-next-line prefer-nullish-coalescing -- boolean OR of two checks
          importsFolder(file, specifier, moduleRoot, "model") ||
          importsFolder(file, specifier, moduleRoot, "containers"),
      )
    ) {
      report()
    }

    if (
      folder === "model" &&
      specifiers.some(
        (specifier) =>
          // oxlint-disable-next-line prefer-nullish-coalescing -- boolean OR of two checks
          importsFolder(file, specifier, moduleRoot, "containers") ||
          importsFolder(file, specifier, moduleRoot, "presentational"),
      )
    ) {
      report()
    }

    if (
      folder === "lib" &&
      specifiers.some(
        (specifier) =>
          specifier === "react" ||
          specifier === "react-dom" ||
          // oxlint-disable-next-line prefer-nullish-coalescing -- boolean OR of two checks
          importsFolder(file, specifier, moduleRoot, "model") ||
          importsFolder(file, specifier, moduleRoot, "containers"),
      )
    ) {
      report()
    }
  }

  return [...offenders]
}

const modules = readdirSync(ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("__"))
  .map((entry) => join(ROOT, entry.name))

const all = modules.flatMap((moduleDir) => violations(moduleDir))

for (const path of all) {
  console.log(path)
}

process.exitCode = all.length === 0 ? 0 : 1
