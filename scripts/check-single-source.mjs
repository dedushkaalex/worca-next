#!/usr/bin/env node
// T1.1 guard: graph vocabulary lives only in packages/contracts.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const ROOT = process.cwd()
const SCAN = ["packages/domain/src", "packages/db/src", "apps/server/src", "apps/cli/src"]

const FORBIDDEN = [
  { name: "node id regex", re: /\/\^n_\[a-z0-9\]/u },
  { name: "wire id regex", re: /\/\^w_\?\[a-z0-9\]/u },
  { name: "port id regex", re: /\/\^\[a-z\]\[A-Za-z0-9\]/u },
  { name: "node kind list", re: /\["agent",\s*"script",\s*"task"/u },
  { name: "graph limits", re: /maxNodes:\s*\d+,\s*maxWires:\s*\d+/u },
]

const files = []

const walk = (dir) => {
  let entries

  try {
    entries = readdirSync(dir)
  } catch {
    return
  }

  for (const entry of entries) {
    const path = join(dir, entry)

    if (statSync(path).isDirectory()) {
      walk(path)
    } else if (/\.(ts|mjs|js)$/u.test(entry) && !/__tests__|\.test\./u.test(path)) {
      files.push(path)
    }
  }
}

for (const dir of SCAN) {
  walk(join(ROOT, dir))
}

const hits = []

for (const file of files) {
  const text = readFileSync(file, "utf8")

  for (const { name, re } of FORBIDDEN) {
    if (re.test(text)) {
      hits.push(`${relative(ROOT, file)}: ${name}`)
    }
  }
}

if (hits.length > 0) {
  console.error("graph vocabulary is re-declared outside packages/contracts:")

  for (const hit of hits) {
    console.error(`  ${hit}`)
  }

  process.exit(1)
}

console.log(
  `single-source guard: ${files.length} files scanned, no graph vocabulary outside packages/contracts`,
)
